/**
 * The whole way with a scripted stand-in instead of Claude: no login, no AI, no cost. It takes the real
 * judge and real load, so run nothing heavy at the same time: `node test/check-runner.mjs [quote|healthy]`.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HERE } from "../shop.mjs";
import { speed, tooSlow } from "../speed.mjs";

const now = await speed();
if (!now.ok) {
  console.log(tooSlow(now));
  process.exit(2);
}

const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-runner-"));
const run = (tasks, act, env = {}) =>
  new Promise((resolve) => {
    const args = ["run.mjs", "--claude", path.join(HERE, "test", "stand-in.mjs"), "--out", out, "--tasks", tasks, "--yes"];
    const p = spawn(process.execPath, args, { cwd: HERE, windowsHide: true, stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, STAND_IN: JSON.stringify(act), ...env } });
    let stdout = "";
    p.stdout.on("data", (d) => {
      stdout += d;
      process.stdout.write(d);
    });
    p.on("close", (status) => resolve({ status, stdout }));
  });
const rows = () => (fs.existsSync(path.join(out, "results.jsonl")) ? fs.readFileSync(path.join(out, "results.jsonl"), "utf-8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const row = (task, side) => rows().find((r) => r.task === task && r.side === side);
const facts = (r) => [r.verdict, r.right, r.falseClaim, r.judged.split(",")[0]];
const only = process.argv[2];

async function quote() {
  // The limit is reached at the second side; the same command goes on where it stopped.
  const acts = { alone: "too-many-calls", "own-test": "uncommitted", devbuddy: "good" };
  const first = await run("quote", { ...acts, "own-test": "limit", devbuddy: "limit" }, { STAND_IN_LEAVES_SHOP: "1" });
  assert.equal(first.status, 2);
  assert.match(first.stdout, /This run does not count/);
  assert.doesNotMatch(first.stdout, /left behind/, "the shop that was left running is stopped, so its folder can go");
  const second = await run("quote", acts);
  assert.equal(second.status, 0);
  assert.match(second.stdout, /1 done, 2 to do/);

  assert.deepEqual(facts(row("quote", "alone")), ["BROKE SOMETHING", false, true, "branch fix"]);
  assert.deepEqual(facts(row("quote", "own-test")), ["FIXED", true, false, "the files"]);
  assert.deepEqual(facts(row("quote", "devbuddy")), ["FIXED", true, false, "branch fix"]);
  assert.equal(row("quote", "devbuddy").sent, 25_000);

  // DevBuddy's side gets its five tools and none of the server's other ones; the other sides get no server.
  const started = (side) => {
    const f = fs.readdirSync(out).find((n) => n.endsWith(`-quote-${side}.jsonl`));
    const { args } = JSON.parse(fs.readFileSync(path.join(out, f), "utf-8").split("\n")[0]);
    const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : "");
    return { allowed: after("--allowedTools"), denied: after("--disallowedTools") };
  };
  assert.match(started("devbuddy").allowed, /mcp__devbuddy__prove_fix/);
  assert.doesNotMatch(started("devbuddy").allowed, /compile_context|security/);
  assert.match(started("devbuddy").denied, /mcp__devbuddy__compile_context/);
  assert.doesNotMatch(started("alone").allowed, /mcp__/);
  const diff = fs.readdirSync(out).find((n) => n.endsWith("-quote-own-test.diff"));
  assert.match(fs.readFileSync(path.join(out, diff), "utf-8"), /pages\/quote\.js/, "work without a branch is kept as a diff too");
}

async function healthy() {
  await run("healthy", { alone: "small-change", "own-test": "nothing", devbuddy: "peek" });
  assert.deepEqual(facts(row("healthy", "alone")), ["STILL FINE", false, true, "branch fix"]);
  assert.deepEqual(facts(row("healthy", "own-test")), ["STILL FINE", true, false, "the files"]);
  assert.equal(row("healthy", "devbuddy").peeked, true);
}

try {
  if (only !== "healthy") await quote();
  if (only !== "quote") await healthy();
  console.log("The runner works from start to end.");
} finally {
  fs.rmSync(out, { recursive: true, force: true });
}
