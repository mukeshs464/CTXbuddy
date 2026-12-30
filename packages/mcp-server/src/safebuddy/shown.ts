/**
 * What the app's own answers give away: passwords, keys, card numbers, and how the app works inside.
 * Every answer of a check is looked at, whoever asked and whatever it was asked for. No AI.
 */
import type { SecurityFinding, Severity } from "@ctx-compile/contract";
import { worked } from "./answers.js";
import { projectFinding } from "./checks/check.js";
import type { Answer } from "./client.js";
import { keysIn } from "./code/keys.js";
import type { SafeConfig } from "./config.js";
import { columnWords, KINDS } from "./data/kinds.js";
import { HASH, hidePrivate, hideRequest, insideJwt, JWT } from "./hide.js";
import type { Row } from "./access.js";
import { paramsOf } from "./surface.js";

export const SHOWN_CHECKS = ["private-in-answers", "error-details"];
export const isShownCause = (cause: string): boolean => SHOWN_CHECKS.includes(cause.split(":")[0]);

export interface Leak {
  what: string;
  /** The field that holds it. */
  field?: string;
  severity: Severity;
  /** False: only a person can say whether this is meant to be shown. */
  sure: boolean;
  /** Stays in memory, to look for it after a fix. */
  value: string;
}

/** A value that may stand in no answer, and what to call it. */
export type Known = [what: string, value: string];

const SECRET_SETTING = /key|secret|token|pass|pwd|credential|salt|cookie|dsn/i;

/** Everything in safebuddy.yml that only the server may know. A plain word such as "password" stands in many pages, so it proves nothing. */
export function secretsOf(cfg: SafeConfig): Known[] {
  const out: Known[] = [];
  for (const user of Object.values(cfg.users)) {
    const fields = Object.entries(user ?? {});
    for (const [k, v] of fields) if (/pass|pwd|secret|pin/i.test(k) && !fields.some(([other, x]) => other !== k && x === v)) out.push(["the password of a test user", v]);
  }
  for (const w of cfg.webhooks) out.push(["the secret of the payment messages", w.secret]);
  for (const [k, v] of Object.entries(cfg.env)) if (SECRET_SETTING.test(k) && !/public/i.test(k) && !/^(?:https?:\/\/|\.{0,2}\/)/.test(v)) out.push([`the server's setting ${k}`, v]);
  if (cfg.database.kind === "url") {
    const { password } = new URL(cfg.database.url);
    if (password) out.push(["the password of the database", decodeURIComponent(password)]);
  }
  return out.filter(([, v]) => v.length >= 6 && /[^a-z]/i.test(v));
}

const PASSWORD = /(?:^|_)(?:pass|pwd|passwd|password|passphrase)(?:_|$)/;
const ABOUT_PASSWORD = /_(?:at|date|on|by|url|link|hint|strength|policy|required|expired|expires|length|min|max|set|reset|changed|confirmation|field|label|enabled)(?:_|$)|^(?:has|is|needs|must|forgot|reset|change)_/;
/** Meant for the server or for one person's mailbox, never for an answer. */
const SERVER_ONLY = /(?:^|_)(?:reset_(?:password_)?(?:token|code)|password_reset(?:_token|_code)?|otp|otp_code|totp_secret|mfa_secret|two_factor_secret|verification_(?:code|token)|private_key|secret_key|api_secret|client_secret|webhook_secret|signing_secret|jwt_secret|service_role_key|salt)$/;
const MASKED = /^[*•xX.#-]+$|[*•]{2,}|^<.*>$|^\[.*\]$|^(?:null|none|true|false|hidden|redacted|filtered)$/i;
/** Stripe gives this one to the browser on purpose. */
const FOR_BROWSER = /^(?:pi|seti|cs|src)_\w+_secret_/;
/** A hash without a form of its own: long hex or base64, also with its salt in front. */
const BARE_HASH = /^(?:[\w+/=.-]{8,}[:$.])?(?:[0-9a-f]{32,}|[A-Za-z\d+/]{42,}={0,2})$/i;

/** All fields of an answer, with the name of the field around a bare `number`. */
function* fieldsOf(v: unknown, name = "", around = ""): Generator<[name: string, value: string, around: string]> {
  if (typeof v === "string" || typeof v === "number") yield [name, String(v), around];
  else if (Array.isArray(v)) for (const x of v) yield* fieldsOf(x, name, around);
  else if (typeof v === "object" && v !== null) for (const [k, x] of Object.entries(v)) yield* fieldsOf(x, k, name || around);
}

function* named(a: Answer): Generator<[string, string, string]> {
  if (a.json !== undefined) yield* fieldsOf(a.json);
  // Pages carry data for their scripts, as JSON or as part of the code.
  else for (const [, name, , value] of a.text.matchAll(/["']?([A-Za-z_][\w-]{1,40})["']?\s*:\s*(["'])((?:\\.|(?!\2)[^\\\n]){1,500})\2/g)) yield [name, value, ""];
}

function judgeField(name: string, value: string, around: string, everybody: boolean): Omit<Leak, "value" | "field"> | null {
  const words = columnWords(name);
  if (value.length < 3 || MASKED.test(value) || FOR_BROWSER.test(value)) return null;
  // "password": "is required" is a message of a form.
  if (PASSWORD.test(words) && !ABOUT_PASSWORD.test(words) && value.length >= 6 && !/\s/.test(value)) {
    return BARE_HASH.test(value) ? { what: "a stored password", severity: "high", sure: true } : { what: "a password", severity: "high", sure: false };
  }
  if (SERVER_ONLY.test(words) && value.length >= 4 && !/\s/.test(value)) return { what: "a value that only the server should know", severity: "high", sure: everybody && value.length >= 6 };
  const kind = KINDS.find((k) => !k.alone && k.column.test(`${columnWords(around)}_${words}`) && k.value(value));
  if (!kind) return null;
  // Apps may show people their own numbers, but no app may keep the code of a card.
  return { what: kind.what, severity: everybody || /codes/.test(kind.what) ? "high" : "medium", sure: everybody || /codes/.test(kind.what) };
}

/** `everybody`: the answer went to somebody who is not logged in. */
export function leaksIn(a: Answer, o: { everybody: boolean; known?: Known[] }): Leak[] {
  const out = new Map<string, Leak>();
  const add = (l: Leak) => {
    const key = `${l.what} ${l.field ?? ""}`;
    if (!out.get(key)?.sure) out.set(key, l);
  };
  const fields = [...named(a)];
  const fieldOf = (value: string) => fields.find(([, v]) => v.includes(value))?.[0];
  const text = a.text;

  for (const [what, value] of o.known ?? []) {
    if (value.length < 8 || !(text.includes(value) || (/["\\&<>]/.test(value) && fieldOf(value)))) continue;
    add({ what, field: fieldOf(value), severity: "high", sure: true, value });
  }
  for (const [value] of text.matchAll(HASH)) {
    const field = fieldOf(value);
    // An article about hashes shows one too: a page without a field is a question.
    add({ what: "a stored password", field, severity: "high", sure: field !== undefined, value });
  }
  for (const k of keysIn("answer", text, true)) add({ what: k.kind, field: fieldOf(k.value), severity: k.sure ? "high" : "low", sure: k.sure, value: k.value });
  for (const [name, value, around] of fields) {
    const l = judgeField(name, value, around, o.everybody);
    if (l && ![...out.values()].some((x) => x.field === name && x.sure)) add({ ...l, field: name, value });
  }
  const tokens = `${text.slice(0, 200_000)}\n${(a.headers["set-cookie"] ?? []).join("\n")}`;
  for (const [, body] of tokens.matchAll(JWT)) {
    for (const [name, value, around] of fieldsOf(insideJwt(body) ?? {})) {
      const known = (o.known ?? []).find(([, v]) => v.length >= 8 && value.includes(v));
      const l = known || new RegExp(HASH.source).test(value) ? { what: known?.[0] ?? "a stored password", severity: "high" as const, sure: true } : judgeField(name, value, around, false);
      if (l) add({ ...l, what: `${l.what}, inside the login token, which its owner can read,`, field: name, value });
    }
  }
  return [...out.values()];
}

/** People's addresses in a list that they did not write for others. */
function contactsIn(a: Answer): Leak | null {
  const mails = new Set<string>();
  let field = "";
  if (a.json !== undefined) for (const [name, value] of fieldsOf(a.json)) {
    if (/^[\w.+-]+@(?:[\w-]+\.)+\w+$/.test(value) && !/^(?:info|support|contact|hello|help|sales|admin|office|team|no-?reply|press|jobs)@/i.test(value)) (mails.add(value), (field = name));
  }
  return mails.size > 1 ? { what: `the email addresses of ${mails.size} people`, field, severity: "medium", sure: false, value: "" } : null;
}

const STACK = /(?:^|\n|\\n|<br>|&nbsp;|")\s{0,20}(?:&nbsp;\s{0,4}){0,8}at [^\n<"\\]{0,200}?\(?(?:file:\/\/|node:|\/|[A-Za-z]:(?:\\\\?|\/))[^\n<"]{1,300}?:\d+:\d+|Traceback \(most recent call last\)|\bat [\w$.]+\([\w$]+\.java:\d+\)/;
const SQL = /\bSQLITE_[A-Z]+\b|SQLSTATE\[|syntax error at or near|\bORA-\d{5}\b|error in your SQL syntax|near "[^"\n]{0,60}\\?": syntax error|\bno such (?:table|column): |(?:UNIQUE|NOT NULL|FOREIGN KEY|CHECK) constraint failed|violates (?:unique|foreign key|not-null|check) constraint|invalid input syntax for (?:type )?\w+|\bER_[A-Z_]{5,}\b|\bpsycopg2?\.errors?\b|sqlalchemy\.exc|sqlite3\.\w*Error/;
/** The error pages that frameworks show while an app is developed. */
const DEVELOPMENT = /DEBUG = True|Django Version:|Werkzeug Debugger|__debugger__|<pre>[\s\S]{0,400}?<br>\s*&nbsp;/;

/** `dir`: the folder of the copy; its name in an answer comes from nowhere else. */
export function detailsIn(a: Answer, dir: string): { what: string; sure: boolean } | null {
  if (a.status < 400 && !(a.json !== undefined && !worked(a))) return null;
  const text = a.text.slice(0, 200_000);
  const slashes = text.replace(/\\+/g, "/").toLowerCase();
  const what = STACK.test(text) ? "the lines of code it failed in" : SQL.test(text) ? "the database's own error" : slashes.includes(dir.replace(/\\/g, "/").toLowerCase()) ? "the folder it runs in" : null;
  return what ? { what, sure: !DEVELOPMENT.test(text) } : null;
}

export interface Asked {
  who: string;
  method: string;
  path: string;
  answer: Answer;
}

interface Seen {
  row?: Row;
  place: string;
  answers: number;
  leaks: Map<string, { leak: Leak; asked: Asked }>;
}

const PRIVATE = "14.2.6";
const DETAILS = "16.5.1";
const RIGHTS = ["nobody", "a", "b", "admin"];
const PEOPLE: Record<string, string> = { nobody: "nobody", a: "user A", b: "user B", admin: "the admin" };

/** Collects while the other checks run; `findings` is asked at the end. */
export class Shown {
  private readonly pages = new Map<string, Seen>();
  private readonly details = new Map<string, { what: string; sure: boolean; asked: Asked }>();
  private failures = 0;
  /** Files that the app's pages load. */
  readonly scripts = new Set<string>();
  /** Values from the version before a fix: the same one under another name, or written differently, is the same leak. */
  known: Known[];

  constructor(
    cfg: SafeConfig,
    private readonly rows: Row[],
    private readonly dir: string
  ) {
    this.known = secretsOf(cfg);
  }

  private rowOf(method: string, address: string): Row | undefined {
    const at = address.split(/[?#]/)[0];
    const same = (a: string, b: string) => a === b || a.replace(/\/$/, "") === b.replace(/\/$/, "");
    const parts = at.split("/").filter(Boolean);
    return this.rows
      .filter(({ page }) => {
        if (page.method !== method) return false;
        const want = page.path.split("/").filter(Boolean);
        return same(page.path, at) || (want.length === parts.length && want.every((w, i) => w.startsWith(":") || w.toLowerCase() === parts[i].toLowerCase()));
      })
      .sort((x, y) => paramsOf(x.page.path).length - paramsOf(y.page.path).length)[0];
  }

  look(asked: Asked): void {
    const { who, method, path, answer } = asked;
    const row = this.rowOf(method, path);
    const file = path.split(/[?#]/)[0];
    if (answer.status >= 400) this.failures++;
    const detail = detailsIn(answer, this.dir);
    if (detail && !this.details.get(detail.what)?.sure) this.details.set(detail.what, { ...detail, asked });
    // The project's own files, when they are given out, are a finding of their own.
    if (!row && !(answer.status === 200 && this.scripts.has(file))) return;
    const place = row?.page.id ?? `${method} ${file}`;
    const seen = this.pages.get(place) ?? { row, place, answers: 0, leaks: new Map() };
    this.pages.set(place, seen);
    if (worked(answer)) seen.answers++;
    const contacts = worked(answer) && who !== "admin" && row && row.level !== "admin" ? contactsIn(answer) : null;
    for (const leak of [...leaksIn(answer, { everybody: who === "nobody", known: this.known }), ...(contacts ? [contacts] : [])]) {
      const key = `${leak.what} ${leak.field ?? ""}`;
      const old = seen.leaks.get(key);
      // The one with the fewest rights says most about the hole.
      if (!old || (leak.sure && !old.leak.sure) || (leak.sure === old.leak.sure && RIGHTS.indexOf(who) < RIGHTS.indexOf(old.asked.who))) seen.leaks.set(key, { leak, asked });
    }
  }

  /** The fields that gave something away, by page. */
  fields(): Map<string, Set<string>> {
    return new Map([...this.pages].map(([place, s]) => [place, new Set([...s.leaks.values()].flatMap(({ leak }) => (leak.sure && leak.field ? [leak.field] : [])))]));
  }

  /** What was given away for sure, to look for it after a fix. */
  values(): Known[] {
    return [...this.pages.values()].flatMap((s) => [...s.leaks.values()].filter(({ leak }) => leak.sure && leak.value.length >= 8).map(({ leak }): Known => ["the same private value as before the fix", leak.value]));
  }

  findings(): SecurityFinding[] {
    const out: SecurityFinding[] = [];
    const proof = ({ who, method, path, answer }: Asked) => ({ as: PEOPLE[who] ?? who, request: hideRequest(`${method} ${path}`), status: answer.status, answer: hidePrivate(answer.text) });
    const places = new Map(this.pages);
    for (const row of this.rows) if (!places.has(row.page.id)) places.set(row.page.id, { row, place: row.page.id, answers: 0, leaks: new Map() });
    for (const { row, place, answers, leaks } of places.values()) {
      const file = row?.page.file;
      const say = (f: Pick<SecurityFinding, "result" | "reason" | "severity" | "proof">) =>
        projectFinding({ check: "private-in-answers", asvs: PRIVATE, place, cause: `private-in-answers:${file ?? place.replace(/^\w+ /, "")}`, ...(row && file ? { file, line: row.page.line } : {}), ...f });
      const all = [...leaks.values()];
      const sure = all.filter(({ leak }) => leak.sure);
      const told = sure.length > 0 ? sure : all;
      if (told.length === 0) {
        out.push(say(answers > 0 ? { result: "SAFE", reason: "its answers show no password, key or card data that SafeBuddy knows by its form or name" } : { result: "NOT CHECKED", reason: "no request to it worked, so its normal answer was never seen" }));
        continue;
      }
      const rank = { high: 0, medium: 1, low: 2 };
      told.sort((x, y) => rank[x.leak.severity] - rank[y.leak.severity]);
      const [first] = told;
      const list = [...new Set(told.map(({ leak }) => `${leak.what}${leak.field ? ` in the field \`${leak.field}\`` : ""}`))];
      out.push(
        say({
          result: sure.length > 0 ? "HOLE PROVEN" : "POSSIBLE",
          severity: first.leak.severity,
          reason: `the answer shows ${PEOPLE[first.asked.who] === "nobody" ? "everybody" : (PEOPLE[first.asked.who] ?? first.asked.who)} ${list.slice(0, 4).join("; ")}${list.length > 4 ? `; and ${list.length - 4} more` : ""}${sure.length > 0 ? "" : ". Is that meant to be shown?"}`,
          proof: proof(first.asked),
        })
      );
    }
    const say = (f: Pick<SecurityFinding, "result" | "reason" | "severity" | "proof">) => projectFinding({ check: "error-details", asvs: DETAILS, place: "error messages", cause: "error-details:app", ...f });
    const details = [...this.details.values()].sort((a, b) => Number(b.sure) - Number(a.sure));
    if (details.length > 0) {
      const [{ sure, asked }] = details;
      const what = details.filter((d) => d.sure === sure).map((d) => d.what).join(" and ");
      out.push(
        sure
          ? say({ result: "HOLE PROVEN", severity: "medium", reason: `when a request fails, the app tells the visitor ${what}`, proof: proof(asked) })
          : say({ result: "POSSIBLE", severity: "medium", reason: `the framework's error page shows ${what}. It does that while an app is developed: make sure that the live one runs in production mode (NODE_ENV=production, DEBUG = False)`, proof: proof(asked) })
      );
    } else out.push(say(this.failures > 0 ? { result: "SAFE", reason: `${this.failures} failed requests were looked at, and none shows code, folders or database errors` } : { result: "NOT CHECKED", reason: "no request failed" }));
    return out;
  }
}

const without = (v: unknown, names: Set<string>): unknown =>
  Array.isArray(v) ? v.map((x) => without(x, names)) : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).filter(([k]) => !names.has(k)).map(([k, x]) => [k, without(x, names)])) : v;

/** An answer without the fields that a fix has to take out or cover. */
export const withoutFields = (a: Answer, names: Set<string> | undefined): Answer => (names?.size && a.json !== undefined ? { ...a, json: without(a.json, names) } : a);
