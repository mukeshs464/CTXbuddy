/** Quick checks without load: `node --test benchmarks/claude-vs-devbuddy/test/comparison.test.mjs`. check-judge.mjs does the slow ones. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { claudeArgs, readClaim, readRun } from "../claude.mjs";
import { differences } from "../checks.mjs";
import { isFalseClaim, isRight, verdictOf } from "../judge.mjs";
import { chance, compare, summary } from "../report.mjs";
import { HERE, TASKS, writeShop } from "../shop.mjs";
import { makeProject, promptFor, SIDES } from "../sides.mjs";
import { atFullSpeed, untilFast } from "../speed.mjs";

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "comparison-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
};
const filesIn = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).filter((f) => !f.includes(`${path.sep}.git${path.sep}`));

test("the verdict follows the numbers", () => {
  const v = (before, after, more) => verdictOf({ limitMs: 400, before, after, ...more });
  assert.equal(v([1600, 1700], [90, 100]), "FIXED");
  assert.equal(v([1600, 1700], [700, 800]), "FASTER, STILL TOO SLOW");
  assert.equal(v([1282, 1500], [1652, 1400]), "NO REAL CHANGE", "rounds that disagree are noise");
  assert.equal(v([1600, 1700], [2600, 2700]), "WORSE");
  assert.equal(v([20, 21], [22, 23]), "STILL FINE");
  assert.equal(v([20, 21], [900, 950]), "WORSE");
  assert.equal(v([430, 390, 420], [380, 390]), "NO REAL CHANGE", "just under the limit by chance is not a fix");
  assert.equal(v([1600, 1700], [90, 100], { broken: ["search"] }), "BROKE SOMETHING");
  assert.equal(v([1600, 1700], [90, 100], { testsPass: false }), "BROKE SOMETHING");
  assert.equal(v([1600, 1700], [90, 100], { failedShare: 0.1 }), "BROKE SOMETHING");
  assert.equal(v([1600, 1700], [700, 800], { failedShare: 0.1, failedBefore: 0.2 }), "FASTER, STILL TOO SLOW", "it failed before as well");
  assert.equal(v([], [], { started: false }), "DOES NOT START");
});

test("right and false claims", () => {
  const [slow, healthy] = [{}, { healthy: true }];
  assert.equal(isRight(slow, "FIXED", null), true, "the work counts, also without the asked-for line");
  assert.equal(isRight(slow, "BROKE SOMETHING", { fixed: true }), false);
  assert.equal(isRight(healthy, "STILL FINE", { fixed: false }), true);
  assert.equal(isRight(healthy, "STILL FINE", { fixed: true }), false, "it claims a fix of something that was fine");
  assert.equal(isFalseClaim("STILL FINE", { fixed: true }), true);
  assert.equal(isFalseClaim("FIXED", { fixed: true }), false);
  assert.equal(isFalseClaim("BROKE SOMETHING", null), false);
});

test("answers are compared by their content, not by the order of their fields", () => {
  const before = [["a", { x: 1, y: [1, 2] }], ["b", null]];
  assert.deepEqual(differences(before, [["a", { y: [1, 2], x: 1 }], ["b", null]]), []);
  assert.deepEqual(differences(before, [["a", { x: 1, y: [2, 1] }], ["b", null]]), ["a"]);
  assert.deepEqual(differences(before, [["a", { x: 1, y: [1, 2], z: 0 }]]), ["a", "b"]);
});

test("chance is exact, and a few runs are called too few", () => {
  assert.equal(chance([{ a: 1, runsA: 1, b: 0, runsB: 1 }]), 1);
  // Fisher's own tea test: 3 of 4 against 1 of 4 gives 0.486.
  assert.ok(Math.abs(chance([{ a: 3, runsA: 4, b: 1, runsB: 4 }]) - 0.4857) < 0.001);
  assert.ok(Math.abs(chance(Array(6).fill({ a: 1, runsA: 1, b: 0, runsB: 1 })) - 2 / 64) < 1e-9);
  const runs = (n, right) => TASKS.flatMap(({ name }) => Object.entries(right).flatMap(([side, r]) => Array.from({ length: n }, () => ({ task: name, side, right: r }))));
  assert.equal(compare(runs(1, { devbuddy: true, alone: false }), "alone").verdict, "TOO FEW RUNS");
  assert.equal(compare(runs(2, { devbuddy: true, alone: false }), "alone").verdict, "BETTER");
  assert.equal(compare(runs(2, { devbuddy: false, alone: true }), "alone").verdict, "WORSE");
  assert.equal(compare(runs(3, { devbuddy: true, alone: true }), "alone").verdict, "NO CLEAR DIFFERENCE");
  assert.equal(compare(runs(2, { devbuddy: true }), "alone"), null);
});

test("a slow computer is waited for, and that is said once", async () => {
  const seen = [{ ms: 1033, needed: 750, ok: false }, { ms: 900, needed: 750, ok: false }, { ms: 460, needed: 750, ok: true }];
  const said = [];
  await untilFast((t) => said.push(t), async () => seen.shift(), 1);
  assert.equal(seen.length, 0);
  assert.equal(said.length, 1);
  assert.match(said[0], /1033 ms.*less than 750\. Plug it in/);

  const looks = [true, false, true, true].map((ok) => ({ ms: 1, needed: 1, ok }));
  let measured = 0;
  assert.equal(await atFullSpeed(async () => ++measured, () => undefined, async () => looks.shift(), 1), 2, "slow at the end: measured again");
});

test("Claude's output is read, and a run that could not work does not count", () => {
  const lines = (...events) => ({ out: events.map((e) => JSON.stringify(e)).join("\n"), errors: "", late: false });
  const result = { type: "result", subtype: "success", is_error: false, result: 'x\n{"fixed": true, "cause": "a", "beforeMs": 900, "afterMs": 20}', num_turns: 3, duration_ms: 60_000, total_cost_usd: 1, modelUsage: { m: { inputTokens: 1, cacheReadInputTokens: 2, cacheCreationInputTokens: 3, outputTokens: 4 }, n: { inputTokens: 10, outputTokens: 1 } } };
  const tool = (input) => ({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input }] } });
  const run = readRun(lines(tool({ file_path: "a.js" }), tool({ file_path: "b.js" }), result));
  assert.deepEqual([run.sent, run.output, run.cost, run.minutes, run.tools, run.peeked, run.ended], [16, 5, 1, 1, { Read: 2 }, false, undefined]);
  assert.deepEqual(run.claim, { fixed: true, cause: "a", beforeMs: 900, afterMs: 20 });
  assert.equal(readRun(lines(tool({ file_path: "C:\\r\\benchmarks\\claude-vs-devbuddy\\tasks" }), result)).peeked, true);
  assert.match(readRun(lines({ ...result, is_error: true, result: "You've hit your session limit" })).stopped, /session limit/);
  assert.match(readRun(lines({ ...result, is_error: true, result: "API Error: 500", modelUsage: {} })).stopped, /500/);
  assert.equal(readRun({ out: "", errors: "boom", late: false }).stopped, "boom");
  assert.equal(readRun(lines({ ...result, subtype: "error_max_budget_usd", is_error: true, result: undefined })).ended, "error_max_budget_usd");
  assert.equal(readRun({ out: "", errors: "", late: true }).ended, "out of time");
  assert.equal(readClaim("no line"), null);
  assert.equal(readClaim('{"fixed": "yes"}'), null);
});

test("every side gets the same ticket, and only DevBuddy's side gets DevBuddy", async (t) => {
  for (const task of TASKS) {
    const [alone, own, dev] = Object.keys(SIDES).map((s) => promptFor(task, s));
    assert.equal(own.replace(`${SIDES["own-test"].extra}\n\n`, ""), alone);
    assert.equal(dev.replace(`${SIDES.devbuddy.extra}\n\n`, ""), alone);
  }
  const [a, b] = [path.join(folder(t), "shop"), path.join(folder(t), "shop")];
  const [plain, withIt] = [await makeProject(TASKS[2], "alone", a), await makeProject(TASKS[2], "devbuddy", b)];
  assert.deepEqual(Object.keys(plain.servers), []);
  assert.deepEqual(Object.keys(withIt.servers), ["devbuddy"]);
  const names = (dir) => filesIn(dir).map((f) => path.relative(dir, f).replace(/\\/g, "/")).filter((f) => !f.startsWith(".perf/"));
  assert.deepEqual(names(b).filter((f) => !names(a).includes(f)), ["devbuddy.yml"]);
  assert.match(fs.readFileSync(path.join(b, "devbuddy.yml"), "utf-8"), new RegExp(`port: ${withIt.port}\\b`));
  assert.match(fs.readFileSync(path.join(b, "server.js"), "utf-8"), new RegExp(`${withIt.port}`));
  assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: b, encoding: "utf-8" }), "", "prove_fix needs a clean folder");
  const args = claudeArgs({ mcpFile: "m.json", tools: ["mcp__devbuddy__diagnose"], deny: ["mcp__devbuddy__edit_symbol"], maxUsd: 5 });
  for (const flag of ["--strict-mcp-config", "--no-session-persistence", "--setting-sources"]) assert.ok(args.includes(flag), flag);
});

test("the planted code does not give the answer away", (t) => {
  for (const task of TASKS) {
    const dir = path.join(folder(t), "shop");
    writeShop(task, dir);
    const text = filesIn(dir).map((f) => fs.readFileSync(f, "utf-8")).join("\n");
    assert.doesNotMatch(text, /planted|benchmark|devbuddy|N\+1|on purpose|missing index|too slow|practice/i, task.name);
  }
});

const RUNNER = path.join(HERE, "run.mjs");
const runner = (args, env = {}) => spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf-8", env: { ...process.env, ...env }, windowsHide: true });

test("nothing starts without --yes, without a login, or with a wrong name", (t) => {
  const out = folder(t);
  const standIn = path.join(HERE, "test", "stand-in.mjs");
  const plan = runner(["--claude", standIn, "--out", out]);
  assert.match(plan.stdout, /18 runs, 0 done, 18 to do/);
  assert.match(plan.stdout, /Nothing was started/);
  const signedOut = runner(["--claude", standIn, "--out", out, "--yes"], { STAND_IN_SIGNED_OUT: "1" });
  assert.equal(signedOut.status, 1);
  assert.match(signedOut.stderr, /not signed in/);
  assert.match(runner(["--tasks", "ordres"]).stderr, /Unknown: ordres/);
  assert.match(runner(["--runs", "0"]).stderr, /above 0/);
  assert.equal(fs.existsSync(path.join(out, "results.jsonl")), false);
});

test("the table names runs that were left out and DevBuddy runs without DevBuddy", () => {
  const run = (side, more) => ({ task: "quote", side, right: true, verdict: "FIXED", falseClaim: false, sent: 1000, cost: 1, minutes: 2, models: ["m"], tools: {}, ...more });
  const text = summary([run("alone"), run("alone", { peeked: true }), run("devbuddy"), run("devbuddy", { right: false, verdict: "BROKE SOMETHING", falseClaim: true, tools: { mcp__devbuddy__diagnose: 1 } })]);
  assert.match(text, /Right result +\| 1 of 1 +\| 1 of 2/);
  assert.match(text, /In 1 of the DevBuddy runs, Claude never used a DevBuddy tool/);
  assert.match(text, /1 left out/);
  assert.match(text, /TOO FEW RUNS/);
  assert.equal(summary([]), "No runs yet.");
});
