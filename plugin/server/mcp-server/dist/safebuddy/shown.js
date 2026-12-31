// packages/mcp-server/dist/safebuddy/shown.js
import { worked } from "./answers.js";
import { projectFinding } from "./checks/check.js";
import { keysIn } from "./code/keys.js";
import { columnWords, KINDS } from "./data/kinds.js";
import { HASH, hidePrivate, hideRequest, insideJwt, JWT } from "./hide.js";
import { paramsOf } from "./surface.js";
var SHOWN_CHECKS = ["private-in-answers", "error-details"], isShownCause = (cause) => SHOWN_CHECKS.includes(cause.split(":")[0]), SECRET_SETTING = /key|secret|token|pass|pwd|credential|salt|cookie|dsn/i;
function secretsOf(cfg) {
  let out = [];
  for (let user of Object.values(cfg.users)) {
    let fields = Object.entries(user ?? {});
    for (let [k, v] of fields)
      /pass|pwd|secret|pin/i.test(k) && !fields.some(([other, x]) => other !== k && x === v) && out.push(["the password of a test user", v]);
  }
  for (let w of cfg.webhooks)
    out.push(["the secret of the payment messages", w.secret]);
  for (let [k, v] of Object.entries(cfg.env))
    SECRET_SETTING.test(k) && !/public/i.test(k) && !/^(?:https?:\/\/|\.{0,2}\/)/.test(v) && out.push([`the server's setting ${k}`, v]);
  if (cfg.database.kind === "url") {
    let { password } = new URL(cfg.database.url);
    password && out.push(["the password of the database", decodeURIComponent(password)]);
  }
  return out.filter(([, v]) => v.length >= 6 && /[^a-z]/i.test(v));
}
var PASSWORD = /(?:^|_)(?:pass|pwd|passwd|password|passphrase)(?:_|$)/, ABOUT_PASSWORD = /_(?:at|date|on|by|url|link|hint|strength|policy|required|expired|expires|length|min|max|set|reset|changed|confirmation|field|label|enabled)(?:_|$)|^(?:has|is|needs|must|forgot|reset|change)_/, SERVER_ONLY = /(?:^|_)(?:reset_(?:password_)?(?:token|code)|password_reset(?:_token|_code)?|otp|otp_code|totp_secret|mfa_secret|two_factor_secret|verification_(?:code|token)|private_key|secret_key|api_secret|client_secret|webhook_secret|signing_secret|jwt_secret|service_role_key|salt)$/, MASKED = /^[*•xX.#-]+$|[*•]{2,}|^<.*>$|^\[.*\]$|^(?:null|none|true|false|hidden|redacted|filtered)$/i, FOR_BROWSER = /^(?:pi|seti|cs|src)_\w+_secret_/, BARE_HASH = /^(?:[\w+/=.-]{8,}[:$.])?(?:[0-9a-f]{32,}|[A-Za-z\d+/]{42,}={0,2})$/i;
function* fieldsOf(v, name = "", around = "") {
  if (typeof v == "string" || typeof v == "number")
    yield [name, String(v), around];
  else if (Array.isArray(v))
    for (let x of v)
      yield* fieldsOf(x, name, around);
  else if (typeof v == "object" && v !== null)
    for (let [k, x] of Object.entries(v))
      yield* fieldsOf(x, k, name || around);
}
function* named(a) {
  if (a.json !== void 0)
    yield* fieldsOf(a.json);
  else
    for (let [, name, , value] of a.text.matchAll(/["']?([A-Za-z_][\w-]{1,40})["']?\s*:\s*(["'])((?:\\.|(?!\2)[^\\\n]){1,500})\2/g))
      yield [name, value, ""];
}
function judgeField(name, value, around, everybody) {
  let words = columnWords(name);
  if (value.length < 3 || MASKED.test(value) || FOR_BROWSER.test(value))
    return null;
  if (PASSWORD.test(words) && !ABOUT_PASSWORD.test(words) && value.length >= 6 && !/\s/.test(value))
    return BARE_HASH.test(value) ? { what: "a stored password", severity: "high", sure: !0 } : { what: "a password", severity: "high", sure: !1 };
  if (SERVER_ONLY.test(words) && value.length >= 4 && !/\s/.test(value))
    return { what: "a value that only the server should know", severity: "high", sure: everybody && value.length >= 6 };
  let kind = KINDS.find((k) => !k.alone && k.column.test(`${columnWords(around)}_${words}`) && k.value(value));
  return kind ? { what: kind.what, severity: everybody || /codes/.test(kind.what) ? "high" : "medium", sure: everybody || /codes/.test(kind.what) } : null;
}
function leaksIn(a, o) {
  let out = /* @__PURE__ */ new Map(), add = (l) => {
    let key = `${l.what} ${l.field ?? ""}`;
    out.get(key)?.sure || out.set(key, l);
  }, fields = [...named(a)], fieldOf = (value) => fields.find(([, v]) => v.includes(value))?.[0], text = a.text;
  for (let [what, value] of o.known ?? [])
    value.length < 8 || !(text.includes(value) || /["\\&<>]/.test(value) && fieldOf(value)) || add({ what, field: fieldOf(value), severity: "high", sure: !0, value });
  for (let [value] of text.matchAll(HASH)) {
    let field = fieldOf(value);
    add({ what: "a stored password", field, severity: "high", sure: field !== void 0, value });
  }
  for (let k of keysIn("answer", text, !0))
    add({ what: k.kind, field: fieldOf(k.value), severity: k.sure ? "high" : "low", sure: k.sure, value: k.value });
  for (let [name, value, around] of fields) {
    let l = judgeField(name, value, around, o.everybody);
    l && ![...out.values()].some((x) => x.field === name && x.sure) && add({ ...l, field: name, value });
  }
  let tokens = `${text.slice(0, 2e5)}
${(a.headers["set-cookie"] ?? []).join(`
`)}`;
  for (let [, body] of tokens.matchAll(JWT))
    for (let [name, value, around] of fieldsOf(insideJwt(body) ?? {})) {
      let known = (o.known ?? []).find(([, v]) => v.length >= 8 && value.includes(v)), l = known || new RegExp(HASH.source).test(value) ? { what: known?.[0] ?? "a stored password", severity: "high", sure: !0 } : judgeField(name, value, around, !1);
      l && add({ ...l, what: `${l.what}, inside the login token, which its owner can read,`, field: name, value });
    }
  return [...out.values()];
}
function contactsIn(a) {
  let mails = /* @__PURE__ */ new Set(), field = "";
  if (a.json !== void 0)
    for (let [name, value] of fieldsOf(a.json))
      /^[\w.+-]+@(?:[\w-]+\.)+\w+$/.test(value) && !/^(?:info|support|contact|hello|help|sales|admin|office|team|no-?reply|press|jobs)@/i.test(value) && (mails.add(value), field = name);
  return mails.size > 1 ? { what: `the email addresses of ${mails.size} people`, field, severity: "medium", sure: !1, value: "" } : null;
}
var STACK = /(?:^|\n|\\n|<br>|&nbsp;|")\s{0,20}(?:&nbsp;\s{0,4}){0,8}at [^\n<"\\]{0,200}?\(?(?:file:\/\/|node:|\/|[A-Za-z]:(?:\\\\?|\/))[^\n<"]{1,300}?:\d+:\d+|Traceback \(most recent call last\)|\bat [\w$.]+\([\w$]+\.java:\d+\)/, SQL = /\bSQLITE_[A-Z]+\b|SQLSTATE\[|syntax error at or near|\bORA-\d{5}\b|error in your SQL syntax|near "[^"\n]{0,60}\\?": syntax error|\bno such (?:table|column): |(?:UNIQUE|NOT NULL|FOREIGN KEY|CHECK) constraint failed|violates (?:unique|foreign key|not-null|check) constraint|invalid input syntax for (?:type )?\w+|\bER_[A-Z_]{5,}\b|\bpsycopg2?\.errors?\b|sqlalchemy\.exc|sqlite3\.\w*Error/, DEVELOPMENT = /DEBUG = True|Django Version:|Werkzeug Debugger|__debugger__|<pre>[\s\S]{0,400}?<br>\s*&nbsp;/;
function detailsIn(a, dir) {
  if (a.status < 400 && !(a.json !== void 0 && !worked(a)))
    return null;
  let text = a.text.slice(0, 2e5), slashes = text.replace(/\\+/g, "/").toLowerCase(), what = STACK.test(text) ? "the lines of code it failed in" : SQL.test(text) ? "the database's own error" : slashes.includes(dir.replace(/\\/g, "/").toLowerCase()) ? "the folder it runs in" : null;
  return what ? { what, sure: !DEVELOPMENT.test(text) } : null;
}
var PRIVATE = "14.2.6", DETAILS = "16.5.1", RIGHTS = ["nobody", "a", "b", "admin"], PEOPLE = { nobody: "nobody", a: "user A", b: "user B", admin: "the admin" }, Shown = class {
  rows;
  dir;
  pages = /* @__PURE__ */ new Map();
  details = /* @__PURE__ */ new Map();
  failures = 0;
  /** Files that the app's pages load. */
  scripts = /* @__PURE__ */ new Set();
  /** Values from the version before a fix: the same one under another name, or written differently, is the same leak. */
  known;
  constructor(cfg, rows, dir) {
    this.rows = rows, this.dir = dir, this.known = secretsOf(cfg);
  }
  rowOf(method, address) {
    let at = address.split(/[?#]/)[0], same = (a, b) => a === b || a.replace(/\/$/, "") === b.replace(/\/$/, ""), parts = at.split("/").filter(Boolean);
    return this.rows.filter(({ page }) => {
      if (page.method !== method)
        return !1;
      let want = page.path.split("/").filter(Boolean);
      return same(page.path, at) || want.length === parts.length && want.every((w, i) => w.startsWith(":") || w.toLowerCase() === parts[i].toLowerCase());
    }).sort((x, y) => paramsOf(x.page.path).length - paramsOf(y.page.path).length)[0];
  }
  look(asked) {
    let { who, method, path, answer } = asked, row = this.rowOf(method, path), file = path.split(/[?#]/)[0];
    answer.status >= 400 && this.failures++;
    let detail = detailsIn(answer, this.dir);
    if (detail && !this.details.get(detail.what)?.sure && this.details.set(detail.what, { ...detail, asked }), !row && !(answer.status === 200 && this.scripts.has(file)))
      return;
    let place = row?.page.id ?? `${method} ${file}`, seen = this.pages.get(place) ?? { row, place, answers: 0, leaks: /* @__PURE__ */ new Map() };
    this.pages.set(place, seen), worked(answer) && seen.answers++;
    let contacts = worked(answer) && who !== "admin" && row && row.level !== "admin" ? contactsIn(answer) : null;
    for (let leak of [...leaksIn(answer, { everybody: who === "nobody", known: this.known }), ...contacts ? [contacts] : []]) {
      let key = `${leak.what} ${leak.field ?? ""}`, old = seen.leaks.get(key);
      (!old || leak.sure && !old.leak.sure || leak.sure === old.leak.sure && RIGHTS.indexOf(who) < RIGHTS.indexOf(old.asked.who)) && seen.leaks.set(key, { leak, asked });
    }
  }
  /** The fields that gave something away, by page. */
  fields() {
    return new Map([...this.pages].map(([place, s]) => [place, new Set([...s.leaks.values()].flatMap(({ leak }) => leak.sure && leak.field ? [leak.field] : []))]));
  }
  /** What was given away for sure, to look for it after a fix. */
  values() {
    return [...this.pages.values()].flatMap((s) => [...s.leaks.values()].filter(({ leak }) => leak.sure && leak.value.length >= 8).map(({ leak }) => ["the same private value as before the fix", leak.value]));
  }
  findings() {
    let out = [], proof = ({ who, method, path, answer }) => ({ as: PEOPLE[who] ?? who, request: hideRequest(`${method} ${path}`), status: answer.status, answer: hidePrivate(answer.text) }), places = new Map(this.pages);
    for (let row of this.rows)
      places.has(row.page.id) || places.set(row.page.id, { row, place: row.page.id, answers: 0, leaks: /* @__PURE__ */ new Map() });
    for (let { row, place, answers, leaks } of places.values()) {
      let file = row?.page.file, say2 = (f) => projectFinding({ check: "private-in-answers", asvs: PRIVATE, place, cause: `private-in-answers:${file ?? place.replace(/^\w+ /, "")}`, ...row && file ? { file, line: row.page.line } : {}, ...f }), all = [...leaks.values()], sure = all.filter(({ leak }) => leak.sure), told = sure.length > 0 ? sure : all;
      if (told.length === 0) {
        out.push(say2(answers > 0 ? { result: "SAFE", reason: "its answers show no password, key or card data that SafeBuddy knows by its form or name" } : { result: "NOT CHECKED", reason: "no request to it worked, so its normal answer was never seen" }));
        continue;
      }
      let rank = { high: 0, medium: 1, low: 2 };
      told.sort((x, y) => rank[x.leak.severity] - rank[y.leak.severity]);
      let [first] = told, list = [...new Set(told.map(({ leak }) => `${leak.what}${leak.field ? ` in the field \`${leak.field}\`` : ""}`))];
      out.push(say2({
        result: sure.length > 0 ? "HOLE PROVEN" : "POSSIBLE",
        severity: first.leak.severity,
        reason: `the answer shows ${PEOPLE[first.asked.who] === "nobody" ? "everybody" : PEOPLE[first.asked.who] ?? first.asked.who} ${list.slice(0, 4).join("; ")}${list.length > 4 ? `; and ${list.length - 4} more` : ""}${sure.length > 0 ? "" : ". Is that meant to be shown?"}`,
        proof: proof(first.asked)
      }));
    }
    let say = (f) => projectFinding({ check: "error-details", asvs: DETAILS, place: "error messages", cause: "error-details:app", ...f }), details = [...this.details.values()].sort((a, b) => Number(b.sure) - Number(a.sure));
    if (details.length > 0) {
      let [{ sure, asked }] = details, what = details.filter((d) => d.sure === sure).map((d) => d.what).join(" and ");
      out.push(say(sure ? { result: "HOLE PROVEN", severity: "medium", reason: `when a request fails, the app tells the visitor ${what}`, proof: proof(asked) } : { result: "POSSIBLE", severity: "medium", reason: `the framework's error page shows ${what}. It does that while an app is developed: make sure that the live one runs in production mode (NODE_ENV=production, DEBUG = False)`, proof: proof(asked) }));
    } else
      out.push(say(this.failures > 0 ? { result: "SAFE", reason: `${this.failures} failed requests were looked at, and none shows code, folders or database errors` } : { result: "NOT CHECKED", reason: "no request failed" }));
    return out;
  }
}, without = (v, names) => Array.isArray(v) ? v.map((x) => without(x, names)) : typeof v == "object" && v !== null ? Object.fromEntries(Object.entries(v).filter(([k]) => !names.has(k)).map(([k, x]) => [k, without(x, names)])) : v, withoutFields = (a, names) => names?.size && a.json !== void 0 ? { ...a, json: without(a.json, names) } : a;
export {
  SHOWN_CHECKS,
  Shown,
  detailsIn,
  isShownCause,
  leaksIn,
  secretsOf,
  withoutFields
};
