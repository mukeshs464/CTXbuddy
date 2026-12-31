// packages/mcp-server/dist/safebuddy/data/stored.js
import { projectFinding } from "../checks/check.js";
import { columnWords, disguises, KINDS, namesPrivate, readable } from "./kinds.js";
import { readStored } from "./read.js";
var isDataCause = (cause) => cause.startsWith("plain-data:"), nothing = (findings) => ({ findings, values: /* @__PURE__ */ new Map(), again: /* @__PURE__ */ new Set(), rows: /* @__PURE__ */ new Map(), empty: [] }), PLAIN = "14.2.4", RIGHTS = "13.2.2", plain = (table, place, f) => projectFinding({ check: "plain-data", asvs: PLAIN, place, cause: `plain-data:${table}`, ...f });
function* shownKeys(world) {
  if (!world.has("a"))
    return;
  let a = world.get("a");
  for (let [name, value] of a.cookies)
    !/csrf|xsrf/i.test(name) && value.length >= 16 && (yield { value, session: !0 });
  a.token && (yield { value: a.token, session: !0 });
  for (let { who, answer } of world.allSeen())
    if (who === "a")
      for (let [, name, value] of answer.text.matchAll(/"(\w*(?:api_?key|secret|token)\w*)"\s*:\s*"([^"\s]{16,})"/gi))
        /csrf|xsrf/i.test(name) || (yield { value, session: !1 });
}
function judgeStored(stored, o = {}) {
  let findings = [], values = /* @__PURE__ */ new Map(), keep = (table, found) => values.set(table, [.../* @__PURE__ */ new Set([...values.get(table) ?? [], ...found])]), moved = /* @__PURE__ */ new Set(), known = (o.known ?? []).filter((v) => v.length >= 8).flatMap(disguises), empty = [], looked = 0;
  for (let c of stored.columns) {
    let place = `${c.table}.${c.column}`;
    if (c.values.length === 0) {
      namesPrivate(c.table, c.column) && empty.push(place);
      continue;
    }
    looked++;
    let say = (f) => findings.push(plain(c.table, place, f));
    if (c.values.some((v) => o.passwords?.includes(v))) {
      say({ result: "HOLE PROVEN", severity: "high", reason: "the password of a test user stands here as plain text" });
      continue;
    }
    let again = c.values.filter((v) => known.some((k) => v.includes(k)));
    if (again.length > 0) {
      moved.add(plain(c.table, place, { result: "HOLE PROVEN", reason: "" }).id), say({ result: "HOLE PROVEN", severity: "high", reason: `${again.length} rows hold the same private values as before the fix, still readable by everybody` });
      continue;
    }
    let names = columnWords(`${c.table}_${c.column}`), hit = !1;
    for (let kind of KINDS) {
      let found = c.values.flatMap((v) => readable(v).find((r) => kind.value(r.text)) ?? []);
      if (found.length === 0)
        continue;
      let named = kind.alone || kind.column.test(names);
      if (!named && !(kind.what === "card numbers" && found.length >= c.values.length * 0.8))
        continue;
      hit = !0, named && keep(c.table, found.map((f) => f.text));
      let reason = `${found.length} of ${c.values.length} rows hold ${kind.what} ${found[0].how}`;
      say(named ? { result: "HOLE PROVEN", severity: kind.severity, reason } : { result: "POSSIBLE", severity: kind.severity, reason: `${c.values.length} rows hold numbers that are built like card numbers. Are they?` });
      break;
    }
    if (hit)
      continue;
    let key = o.keys?.find((k) => c.values.includes(k.value));
    key?.session ? say({ result: "POSSIBLE", severity: "low", reason: "logins stand here as they are sent, so whoever reads the database can use them. Many frameworks do this; storing only a hash is safer" }) : key && (keep(c.table, [key.value]), say({ result: "HOLE PROVEN", severity: "medium", reason: "a key that the app gives to user A stands here as plain text" }));
  }
  let total = [...stored.rows.values()].reduce((a, b) => a + b, 0);
  return total === 0 ? findings.push(plain("app", "the test database", { result: "NOT CHECKED", reason: "it is empty; let `setup` fill it with invented data" })) : empty.length > 0 && findings.push(plain("app", "empty private columns", { result: "NOT CHECKED", reason: `${empty.slice(0, 5).join(", ")} hold nothing in the test data; let \`setup\` fill them with invented values` })), total > 0 && !findings.some((f) => f.result === "HOLE PROVEN") && findings.push(plain("app", "the test database", { result: "SAFE", reason: `${looked} filled columns in ${stored.rows.size} tables hold no readable card, bank or ID number, no password of a test user, and no key that the app shows` })), { findings, values, again: moved, rows: stored.rows, empty };
}
function compareStored(cause, before, after) {
  let table = cause.slice(cause.indexOf(":") + 1), had = new Set(before.findings.filter((f) => f.result === "HOLE PROVEN").map((f) => f.id)), out = after.findings.filter((f) => f.cause === cause || after.again.has(f.id) && !had.has(f.id)), failed = after.findings.find((f) => f.result === "NOT CHECKED" && f.page === "the test database");
  for (let h of before.findings.filter((f) => f.cause === cause && f.result === "HOLE PROVEN" && !out.some((o) => o.id === f.id))) {
    let why = failed?.reason ?? (after.empty.includes(h.page) ? `${h.page} is empty now, so nothing can be seen in it` : after.rows.get(table) === 0 ? `the table ${table} is empty now, so nothing can be seen in it` : void 0);
    out.push(why ? { ...h, result: "NOT CHECKED", reason: why } : { ...h, result: "SAFE", reason: "the values from before stand nowhere in the test database any more, also not backwards, in base64 or in hex" });
  }
  return out;
}
function rightsFinding(world, stored) {
  let say = (f) => projectFinding({ check: "database-rights", asvs: RIGHTS, place: "the app's database user", cause: "database-rights:app", ...f });
  if (world.cfg.database.kind === "file" || !stored.user)
    return say({ result: "DOESN'T APPLY", reason: "an SQLite file has no users; who may read the file decides" });
  let { name, admin } = stored.user;
  return admin.length === 0 ? say({ result: "SAFE", reason: `the test user "${name}" is no administrator. Give the real one the same rights` }) : say({ result: "POSSIBLE", severity: "medium", reason: `the test user "${name}" is an administrator of the database (${admin.join(", ")}). If the real app uses such a user too, one hole in the app opens every database on that server. Give it a user of its own that may only read and write the app's tables` });
}
async function dataFindings(world, known) {
  let { cfg, app } = world;
  if (cfg.database.kind === "memory")
    return nothing([plain("app", "the test database", { result: "DOESN'T APPLY", reason: "the app keeps its data in memory" })]);
  try {
    let stored = await readStored(app), passwords = Object.values(cfg.users).flatMap((u) => Object.entries(u ?? {}).filter(([k, v]) => /pass|pwd/i.test(k) && v.length >= 6).map(([, v]) => v)), look = judgeStored(stored, { known, passwords, keys: [...shownKeys(world)] });
    return { ...look, findings: [...look.findings, rightsFinding(world, stored)] };
  } catch (e) {
    let reason = e.message;
    return nothing([
      plain("app", "the test database", { result: "NOT CHECKED", reason }),
      projectFinding({ check: "database-rights", asvs: RIGHTS, place: "the app's database user", cause: "database-rights:app", result: "NOT CHECKED", reason })
    ]);
  }
}
export {
  compareStored,
  dataFindings,
  isDataCause,
  judgeStored
};
