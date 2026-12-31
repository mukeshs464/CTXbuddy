// packages/mcp-server/dist/safebuddy/prove.js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { proofBase } from "../proofBase.js";
import { toAccessRow } from "./access.js";
import { steady, worked } from "./answers.js";
import { askMore, attackAll, clean, commitOf, newRunId, NOT_COVERED, withApp } from "./check.js";
import { normalOrder } from "./checks/money.js";
import { lostMessages } from "./checks/webhooks.js";
import { compareCode, isCodeCause } from "./code/look.js";
import { disguises } from "./data/kinds.js";
import { compareStored, dataFindings, isDataCause } from "./data/stored.js";
import { brokenPages, isSettingsCause, settingsFindings } from "./site/app.js";
import { isShownCause, withoutFields } from "./shown.js";
import { paramsOf, SAFE_METHODS } from "./surface.js";
import { DoesNotRun } from "./testApp.js";
import { decideFix } from "./verdict.js";
import { ENDS_SESSION, NAMES, ONLY_ONCE } from "./world.js";
var PEOPLE = ["nobody", "a", "b", "admin"], mayUse = (row, who) => !row.sure || row.level === "anyone" || (who === "admin" ? row.level !== "owner" : who !== "nobody" && row.level !== "admin");
async function reading(world, old) {
  let out = /* @__PURE__ */ new Map();
  await world.reset();
  let open = async ({ page, level }, people) => {
    if (!(page.method !== "GET" || ENDS_SESSION.test(page.path)))
      for (let who of people) {
        if (!world.has(who))
          continue;
        let address = page.path;
        if (paramsOf(address).length > 0) {
          let owner = who === "b" ? "b" : "a", items = world.itemsOf(address, owner, owner === "a" ? "b" : "a"), known = old?.get(`${who} ${page.id}`)?.address, mine = items === "shared" ? [] : items, chosen = known && (mine.includes(known) || mine.length === 0) ? known : mine[0];
          if (!chosen || level === "owner" && (who === "nobody" || who === "admin"))
            continue;
          address = chosen;
        }
        let answer = await world.get(who).send("GET", address);
        out.set(`${who} ${page.id}`, { ok: worked(answer), status: answer.status, text: steady(answer), address, answer });
      }
  }, simple = (r) => paramsOf(r.page.path).length === 0;
  await Promise.all(PEOPLE.map(async (who) => {
    for (let row of world.rows)
      simple(row) && await open(row, [who]);
  }));
  for (let row of world.rows)
    simple(row) || await open(row, PEOPLE);
  for (let [key, use] of out) {
    if (use.status < 500 || !use.address)
      continue;
    let answer = await world.get(key.split(" ")[0]).send("GET", use.address);
    out.set(key, { ...use, ok: worked(answer), status: answer.status, text: steady(answer), answer });
  }
  return out;
}
async function writing(world, old) {
  let out = /* @__PURE__ */ new Map();
  for (let row of world.rows) {
    let { page, level, sure } = row;
    if (SAFE_METHODS.has(page.method) || !sure || level === "anyone" || ENDS_SESSION.test(page.path))
      continue;
    let who = level === "admin" ? "admin" : "a";
    if (!world.has(who))
      continue;
    let address = page.path;
    if (paramsOf(address).length > 0) {
      let item = await world.freshItem(address, who, who === "a" ? "b" : void 0), chosen = item && item !== "shared" ? item : old?.get(`${who} ${page.id}`)?.address;
      if (!chosen)
        continue;
      address = chosen;
    } else if (page.method === "DELETE")
      continue;
    let body = await world.bodyFor(row, world.marker(), who, address), answer = await world.get(who).send(page.method, address, { body, as: world.cfg.login?.send }), text = (worked(answer) ? await normalOrder(world, row) : null) ?? old?.get(`${who} ${page.id}`)?.text ?? "";
    out.set(`${who} ${page.id}`, { ok: worked(answer), status: answer.status, text, address }), address === page.path && ONLY_ONCE.test(page.path) && await world.reset();
  }
  return out;
}
function compareUse(rows, before, again, after) {
  let out = [];
  for (let [key, old] of before) {
    let [who, ...rest] = key.split(" "), id = rest.join(" "), row = rows.find((r) => r.page.id === id), now = after.get(key);
    if (!row)
      continue;
    let allowed = mayUse(row, who), name = NAMES[who];
    if (allowed && old.ok && !now)
      out.push(`${id} is gone or has no item for ${name} any more`);
    else if (now)
      allowed && old.ok && !now.ok ? out.push(`${name} can no longer use ${id} (status ${old.status} before, ${now.status} now)`) : allowed && old.ok && old.text !== now.text && again.every((a) => a.get(key)?.text === old.text) ? out.push(`${name} gets a different answer from ${id}`) : !allowed && !old.ok && now.ok && out.push(`${name} can now open ${id}, which was refused before`);
    else continue;
  }
  return out;
}
var changedFiles = (repoPath, from, to) => spawnSync("git", ["diff", "--name-only", from, to], { cwd: repoPath, encoding: "utf-8", windowsHide: !0 }).stdout.split(`
`).filter(Boolean);
async function proveFix(o) {
  let holes = o.found.findings.filter((f) => f.cause === o.cause && f.result === "HOLE PROVEN");
  if (holes.length === 0)
    throw new Error(`The last check has no proven hole with the cause "${o.cause}".`);
  let fix = commitOf(o.repoPath, o.ref), old = proofBase(o.repoPath, o.ref, o.base)?.commit ?? commitOf(o.repoPath);
  if (old === fix)
    throw new Error(`${o.ref} is the same commit as the version before it; commit the fix first.`);
  let ids = new Set(holes.map((h) => `${h.check} ${h.page}`)), isHole = (check, row) => ids.has(`${check.id} ${row.page.id}`), [ofCode, ofSettings, ofData, ofShown] = [isCodeCause(o.cause), isSettingsCause(o.cause), isDataCause(o.cause), isShownCause(o.cause)], holePages = new Set(holes.map((h) => h.page)), temp = fs.mkdtempSync(path.join(os.tmpdir(), "safebuddy-data-")), data = path.join(temp, "filled.db"), shownFindings = async (world, old2) => {
    await attackAll(world, (l) => o.say(`Proof: ${l}`), (_, row) => holePages.has(row.page.id)), await askMore(world);
    let had = new Set(old2?.shown.filter((f) => f.result === "HOLE PROVEN").map((f) => f.id)), kind = o.cause.split(":")[0];
    return world.shown.findings().filter((f) => f.cause === o.cause || old2 && f.check === kind && f.result === "HOLE PROVEN" && !had.has(f.id));
  }, side = (commit, name, old2) => (o.say(`Proof: ${name} (${commit.slice(0, 7)})`), withApp({ ...o, commit, ...old2 && !ofData && fs.existsSync(data) ? { data } : {} }, async (world) => {
    !old2 && fs.existsSync(world.app.filled) && fs.copyFileSync(world.app.filled, data);
    for (let r of world.rows)
      Object.assign(r, (({ level, sure, why }) => ({ level, sure, why }))(old2?.rows.find((l) => l.page.id === r.page.id) ?? r));
    old2 && ofShown && world.shown.known.push(...old2.values.flatMap(([what, v]) => disguises(v).map((d) => [what, d])));
    let read = await reading(world, old2?.read), unshown = await brokenPages(world), write = await writing(world, old2?.write);
    for (let lost of await lostMessages(world))
      unshown.set(lost, lost);
    let stored = ofData ? await dataFindings(world, old2?.stored?.values.get(o.cause.slice(o.cause.indexOf(":") + 1))) : null, again2 = old2 ? read : await reading(world, read);
    !ofCode && !ofData && await world.reset();
    let findings = ofCode ? [] : stored ? old2?.stored ? compareStored(o.cause, old2.stored, stored) : stored.findings.filter((f) => f.cause === o.cause) : ofSettings ? await settingsFindings(world, o.cause) : ofShown ? await shownFindings(world, old2) : await attackAll(world, (l) => o.say(`Proof: ${l}`), isHole);
    return await world.app.close(), { stored, findings, unshown, read, again: again2, write, tests: await world.app.test(), rows: world.rows, sharesData: world.app.sharesData, fields: world.shown.fields(), values: world.shown.values(), shown: ofShown ? world.shown.findings() : [] };
  })), ofBoth = ofCode ? compareCode({ repoPath: o.repoPath, old, fix, cause: o.cause, holes, askPublicList: o.cfg.libraries }) : null;
  ofBoth?.catch(() => {
  });
  let doesNotRun, { before, after, again } = await (async () => {
    try {
      let before2 = await side(old, "the version before the fix"), after2 = await side(fix, "the version with the fix", before2).catch((e) => {
        if (!(e instanceof DoesNotRun))
          throw e;
        return doesNotRun = e.message, { ...before2, findings: [] };
      });
      if (doesNotRun !== void 0)
        return { before: before2, after: after2, again: [before2.again] };
      if (after2.sharesData || !o.cfg.setup)
        return { before: before2, after: after2, again: [before2.again] };
      o.say("Proof: the version before the fix once more, with new test data");
      let fresh = await withApp({ ...o, commit: old }, (world) => reading(world, before2.read));
      return { before: before2, after: after2, again: [before2.again, fresh] };
    } finally {
      fs.rmSync(temp, { recursive: !0, force: !0, maxRetries: 5, retryDelay: 200 });
    }
  })(), code = await ofBoth;
  if (ofShown)
    for (let uses of [before.read, after.read, ...again])
      for (let [key, use] of uses)
        use.answer && (use.text = steady(withoutFields(use.answer, before.fields.get(key.slice(key.indexOf(" ") + 1)))));
  if (ofSettings && after.findings.length > 0 && after.findings.every((f) => f.result !== "HOLE PROVEN" && f.result !== "NOT CHECKED"))
    for (let h of before.findings.filter((f) => f.result === "HOLE PROVEN" && !after.findings.some((a) => a.id === f.id)))
      after.findings.push({ ...h, result: "SAFE", reason: `is gone; now there is ${after.findings.map((f) => f.page).join(", ")}` });
  let broken = [
    ...doesNotRun !== void 0 ? ["the app does not run any more with the fix"] : [],
    ...compareUse(before.rows, before.read, again, after.read),
    ...compareUse(before.rows, before.write, [before.write], after.write),
    ...[...after.unshown].filter(([key]) => !before.unshown.has(key)).map(([, text]) => text)
  ], { verdict, reasons } = decideFix({
    before: code?.before ?? before.findings,
    // Without a running app, nothing is known about its settings.
    after: code?.after ?? (doesNotRun === void 0 ? after.findings : before.findings.map((f) => ({ ...f, result: "NOT CHECKED", reason: "the app does not run" }))),
    broken,
    testsBroke: before.tests?.passed === !0 && after.tests?.passed === !1
  }), word = (t) => t === null ? "none" : t.passed ? "pass" : "fail", touched = changedFiles(o.repoPath, old, fix).filter((f) => /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.|(?:^|\/)test_\w+\.py$|(?:safebuddy|devbuddy)\.yml$/.test(f)), now = /* @__PURE__ */ new Date();
  return clean(o.cfg, {
    schemaVersion: "1",
    kind: "proof",
    runId: newRunId("proof", now),
    createdAt: now.toISOString(),
    commit: fix,
    access: after.rows.map(toAccessRow),
    findings: code?.after ?? after.findings,
    notCovered: NOT_COVERED,
    notes: [
      ...code?.notes ?? [],
      ...o.cause.startsWith("cross-site-reading:") ? ["If your own front end runs on another address, make sure that the fix allows it by name: SafeBuddy cannot know that address."] : [],
      ...doesNotRun !== void 0 ? [doesNotRun, "If the app now needs a setting to start, add a made-up value under `env` in safebuddy.yml."] : [],
      ...touched.length ? [`The fix also changes ${touched.join(", ")}: a person should look at that.`] : [],
      ...after.tests && !after.tests.passed ? [`Last lines of the tests with the fix:
${after.tests.tail}`] : []
    ],
    proof: { ref: o.ref, cause: o.cause, verdict, reasons, tests: `${word(before.tests)} before, ${doesNotRun === void 0 ? word(after.tests) : "not run"} after` }
  });
}
export {
  compareUse,
  proveFix
};
