// packages/mcp-server/dist/safebuddy/check.js
import { spawnSync } from "node:child_process";
import path from "node:path";
import { copyAt } from "../proofBase.js";
import { accessTable, keepLevels, toAccessRow } from "./access.js";
import { ACCESS_CHECKS } from "./checks/access.js";
import { findingOf } from "./checks/check.js";
import { MONEY_CHECKS } from "./checks/money.js";
import { WEBHOOK_CHECKS } from "./checks/webhooks.js";
import { lookAtCode } from "./code/look.js";
import { hideCards } from "./data/kinds.js";
import { dataFindings } from "./data/stored.js";
import { atOnce } from "./pool.js";
import { settingsFindings } from "./site/app.js";
import { hideKeys } from "./hide.js";
import { secretsOf } from "./shown.js";
import { findPages, paramsOf } from "./surface.js";
import { TestApp } from "./testApp.js";
import { ENDS_SESSION, ONLY_ONCE, World } from "./world.js";
var CHECKS = [...ACCESS_CHECKS, ...MONEY_CHECKS, ...WEBHOOK_CHECKS], NOT_COVERED = [
  "input: SQL injection, XSS, wrong or very long values, uploads, reading files, calling internal addresses",
  "accounts: CSRF, rate limits, sessions after logout, how passwords are stored",
  "errors that only wrong input causes: the messages of failed requests were read, but none was made to fail with bad values",
  "HTTPS on the real address: `safebuddy site <address>` looks at that",
  "money: coupons used twice, refunds, stock, and two orders at the same moment"
], ORDER = ["GET", "POST", "PATCH", "PUT", "DELETE"];
function commitOf(repoPath, ref = "HEAD") {
  let r = spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { cwd: repoPath, encoding: "utf-8", windowsHide: !0 });
  if (r.status !== 0)
    throw new Error(`${repoPath} has no commit "${ref}". SafeBuddy works on a copy made by Git, so commit the project first.`);
  return r.stdout.trim();
}
async function withApp(o, use) {
  let copy = copyAt(o.repoPath, o.commit);
  try {
    let dir = path.join(copy.cwd, path.relative(o.repoPath, o.cfg.app.appDir)), app = await TestApp.open(o.cfg, dir, o.say, o.data);
    try {
      let { pages, notes } = await findPages(o.compiler, o.cfg, dir, copy.cwd, app.env());
      if (pages.length === 0)
        throw new Error("No pages were found in the code.");
      o.say(`${pages.length} pages found at commit ${o.commit.slice(0, 7)}`);
      let world = new World(o.cfg, app, accessTable(o.cfg, pages), notes);
      return await world.open(), await use(world);
    } finally {
      await app.close();
    }
  } finally {
    copy.remove();
  }
}
async function attackAll(world, say, only = () => !0) {
  let rows = [...world.rows].sort((x, y) => ORDER.indexOf(x.page.method) - ORDER.indexOf(y.page.method)), out = [];
  for (let check of CHECKS) {
    let mine = rows.filter((r) => check.applies(r, world) && only(check, r));
    if (mine.length === 0)
      continue;
    out.length > 0 && await world.reset();
    let failed = (f) => f.result === "NOT CHECKED" && /status 5\d\d/.test(f.reason), attack = async (row) => findingOf(check, row, await check.run(world, row).catch((e) => ({ result: "NOT CHECKED", reason: e.message }))), reads = mine.filter((r) => r.page.method === "GET"), found = await atOnce(reads, attack);
    for (let [i, f] of found.entries())
      failed(f) && (found[i] = await attack(reads[i]));
    out.push(...found);
    for (let row of mine)
      row.page.method !== "GET" && out.push(await attack(row));
    let holes = out.filter((f) => f.check === check.id && f.result === "HOLE PROVEN").length;
    say(`${check.title}: ${mine.length} pages, ${holes} proven holes`);
  }
  return out;
}
function newRunId(kind, now = /* @__PURE__ */ new Date()) {
  return `${kind}-${now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}`;
}
async function runCheck(o) {
  let commit = commitOf(o.repoPath, o.ref);
  o.code || o.say("Looking for keys in the code and its Git history, and for old libraries");
  let reading = o.code ? Promise.resolve(o.code) : lookAtCode({ repoPath: o.repoPath, commit, askPublicList: o.cfg.libraries, history: !0 });
  return reading.catch(() => {
  }), withApp({ ...o, commit }, async (world) => {
    o.access && keepLevels(world.rows, o.access);
    let settings = await settingsFindings(world), attacks = await attackAll(world, o.say), data = await dataFindings(world), code = await reading;
    await askMore(world);
    let findings = [...attacks, ...world.shown.findings(), ...settings, ...data.findings, ...code.findings], unknown = o.cfg.webhooks.filter((w) => !world.rows.some((r) => r.page.id === w.request)).map((w) => w.request), now = /* @__PURE__ */ new Date();
    return clean(o.cfg, {
      schemaVersion: "1",
      kind: "check",
      runId: newRunId("check", now),
      createdAt: now.toISOString(),
      commit,
      access: world.rows.map(toAccessRow),
      findings,
      notCovered: NOT_COVERED,
      notes: [...world.notes, ...code.notes, ...unknown.length ? [`Not checked, because the app has no such page: ${unknown.join(", ")}, under \`webhooks\` in safebuddy.yml.`] : []]
    });
  });
}
var MAX_ASKED = 15;
async function askMore(world) {
  let nobody = world.get("nobody"), scripts = /* @__PURE__ */ new Set(), base = `http://127.0.0.1:${world.app.port}`;
  for (let { path: at, answer } of world.allSeen())
    if (/html/i.test(answer.type))
      for (let [, src] of answer.text.matchAll(/<script\b[^>]*\bsrc=["']?([^"'\s>]+)/gi)) {
        let url = URL.canParse(src, base + at) ? new URL(src, base + at) : null;
        url?.origin === base && scripts.add(decodeURI(url.pathname));
      }
  let who = world.has("a") ? world.get("a") : nobody, gone = world.rows.filter((r) => r.page.method === "GET" && paramsOf(r.page.path).length === 1 && !ENDS_SESSION.test(r.page.path) && !ONLY_ONCE.test(r.page.path)).map((r) => r.page.path.replace(/:\w+/, "no-such-item")), ask = (v) => (p) => v.send("GET", p).then(() => {
  }, () => {
  }), chosen = [...scripts].sort().slice(0, MAX_ASKED);
  for (let s of chosen)
    world.shown.scripts.add(s);
  await atOnce(chosen, ask(nobody)), await atOnce(["/safebuddy-no-such-page", ...gone.slice(0, MAX_ASKED)], ask(who));
}
function clean(cfg, report) {
  let known = secretsOf(cfg).map(([, v]) => v), hide = (s) => hideKeys(hideCards(s), known);
  return {
    ...report,
    findings: report.findings.map((f) => ({ ...f, reason: hide(f.reason), ...f.proof ? { proof: { ...f.proof, request: hide(f.proof.request), answer: hide(f.proof.answer) } } : {} })),
    notes: report.notes.map(hide),
    ...report.proof ? { proof: { ...report.proof, reasons: report.proof.reasons.map(hide) } } : {}
  };
}
async function runCodeCheck(o) {
  let commit = commitOf(o.repoPath, o.ref);
  o.say("Looking for keys in the code and its Git history, and for old libraries");
  let { findings, notes } = await lookAtCode({ ...o, commit, history: !0 }), now = /* @__PURE__ */ new Date();
  return {
    schemaVersion: "1",
    kind: "check",
    runId: newRunId("code", now),
    createdAt: now.toISOString(),
    commit,
    access: [],
    findings,
    notCovered: ["everything that needs the running app: who may open what, headers, cookies, other websites, logs, prices, payment messages and stored data", ...NOT_COVERED],
    notes
  };
}
export {
  CHECKS,
  NOT_COVERED,
  askMore,
  attackAll,
  clean,
  commitOf,
  newRunId,
  runCheck,
  runCodeCheck,
  withApp
};
