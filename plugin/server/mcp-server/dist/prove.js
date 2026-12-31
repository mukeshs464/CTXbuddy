// packages/mcp-server/dist/prove.js
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { runSetup } from "./setup.js";
import { switchOff } from "./startup.js";
var run = promisify(execFile), TASK_TIMEOUT_MS = 30 * 6e4, CHECK_TIMEOUT_MS = 10 * 6e4, mean = (v) => v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0, T95 = [12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.2, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.1, 2.09, 2.09, 2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05, 2.04];
function compare(without, withIt) {
  let a = mean(without), b = mean(withIt), saved = a > 0 ? (a - b) / a : 0;
  if (without.length < 2 || withIt.length < 2 || a <= 0)
    return { without: a, with: b, saved, range: null };
  let spread = (v, m) => v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1) / v.length, va = spread(without, a), vb = spread(withIt, b), df = va + vb === 0 ? 30 : (va + vb) ** 2 / (va ** 2 / (without.length - 1) + vb ** 2 / (withIt.length - 1)), half = T95[Math.min(30, Math.max(1, Math.floor(df))) - 1] * Math.sqrt(va + vb) / a;
  return { without: a, with: b, saved, range: [saved - half, saved + half] };
}
function judge(runs) {
  let of = (arm) => runs.filter((r) => r.arm === arm), ended = (arm) => of(arm).filter((r) => !r.failed), right = (arm) => ended(arm).filter((r) => r.right !== !1), [without, withIt] = [right("without"), right("with")], sent = compare(without.map((r) => r.sent), withIt.map((r) => r.sent)), cost = compare(without.map((r) => r.cost), withIt.map((r) => r.cost)), done = (verdict, why) => ({ verdict, why, runs, sent, cost }), share = (arm) => of(arm).length ? right(arm).length / of(arm).length : 0;
  if (runs.length === 0)
    return done("NOT PROVEN", "Nothing ran.");
  if (without.length === 0)
    return done("NOT PROVEN", "No run without CTXbuddy ended with a right result, so there is nothing to compare with.");
  if (share("with") < share("without"))
    return done("WORSE RESULT", `Right results: ${without.length} of ${of("without").length} without CTXbuddy, ${withIt.length} of ${of("with").length} with it. Fewer tokens do not make up for that.`);
  if (!sent.range)
    return done("NOT PROVEN", "At least two right results on each side are needed; use --runs 3 or more.");
  let [low, high] = sent.range, change = (v) => `${Math.abs(v * 100).toFixed(0)}% ${v < 0 ? "more" : "fewer"}`, within = change(low) === change(high) ? `${change(low)} tokens` : `between ${change(low)} and ${change(high)} tokens`;
  return low > 0 ? done("SAVES TOKENS", `The result is as good with ${within}.`) : high < 0 ? done("COSTS MORE", `The result is the same with ${within}.`) : done("NO CLEAR DIFFERENCE", `The runs differ too much from each other: it could be ${within}. More runs make this narrower.`);
}
function readAnswer(text) {
  let start = text.lastIndexOf('{"type":"result"'), a;
  try {
    a = JSON.parse(text.slice(start < 0 ? text.indexOf("{") : start));
  } catch {
    return { sent: 0, output: 0, cost: 0, turns: 0, seconds: 0, failed: text.trim().slice(0, 200) || "claude gave no answer" };
  }
  let models = Object.values(a.modelUsage ?? {}), u = a.usage ?? {}, all = models.length ? models.map((m) => [(m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0), m.outputTokens ?? 0]) : [[(u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), u.output_tokens ?? 0]], sum = (i) => all.reduce((n, m) => n + m[i], 0);
  return {
    sent: sum(0),
    output: sum(1),
    cost: a.total_cost_usd ?? 0,
    turns: a.num_turns ?? 0,
    seconds: Math.round((a.duration_ms ?? 0) / 1e3),
    ...a.is_error ? { failed: (a.result ?? "claude reported an error").slice(0, 200) } : {}
  };
}
var git = async (dir, ...args) => (await run("git", ["-C", dir, ...args], { maxBuffer: 1 << 26 })).stdout;
async function fromCommit(repo, commit) {
  let sha = (await git(repo, "rev-parse", "--verify", `${commit}^{commit}`)).trim(), parent = (await git(repo, "rev-parse", "--verify", `${sha}^`)).trim(), files = (await git(repo, "show", "--format=", "--name-only", "--diff-filter=AM", sha)).split(`
`).filter((f) => /(?:^|\/)(?:tests?|__tests__|spec)\/|[._-](?:test|spec)\.|(?:^|\/)test_|Tests?\.\w+$/.test(f));
  if (files.length === 0)
    throw new Error(`${commit} changes no test, so nothing could check the result. Choose a commit with tests, or give --task and --check.`);
  return { task: (await git(repo, "log", "-1", "--format=%B", sha)).trim(), hidden: { commit: sha, files }, ref: parent };
}
async function makeCopy(repo, dir, ref) {
  await fs.mkdir(dir, { recursive: !0 }), await run("git", ["init", "-q", dir]);
  let sha = (await git(repo, "rev-parse", "--verify", `${ref}^{commit}`)).trim();
  await git(dir, "config", "core.longpaths", "true"), await git(dir, "fetch", "-q", "--depth", "1", "--upload-pack", "git -c uploadpack.allowAnySHA1InWant=true upload-pack", pathToFileURL(path.resolve(repo)).href, sha), await git(dir, "checkout", "-q", "-b", "main", "FETCH_HEAD");
}
async function linkLibraries(repo, dir) {
  for (let name of ["node_modules", ".venv", "vendor"]) {
    let from = path.join(repo, name);
    !(await fs.stat(from).catch(() => null))?.isDirectory() || await fs.stat(path.join(dir, name)).catch(() => null) || (await fs.symlink(from, path.join(dir, name), "junction"), await fs.appendFile(path.join(dir, ".git", "info", "exclude"), `${name}
`));
  }
}
function shell(command, cwd, timeout) {
  return new Promise((resolve) => {
    let p = spawn(command, { cwd, shell: !0, stdio: "ignore", windowsHide: !0, timeout });
    p.on("error", () => resolve(!1)), p.on("close", (code) => resolve(code === 0));
  });
}
async function findClaude(name) {
  if (process.platform !== "win32")
    return { file: name, shell: !1 };
  let found = /[\\/]/.test(name) ? [name] : (await run("where.exe", [name]).catch(() => ({ stdout: "" }))).stdout.split(/\r?\n/).filter(Boolean), file = found.find((f) => /\.exe$/i.test(f)) ?? found.find((f) => /\.(?:cmd|bat)$/i.test(f)) ?? name;
  return { file, shell: /\.(?:cmd|bat)$/i.test(file) };
}
async function askClaude(o, cwd, settings) {
  let { file, shell: shell2 } = await findClaude(o.claude), args = ["-p", "--output-format", "json", "--permission-mode", "acceptEdits", "--allowedTools", "Bash,PowerShell,Read,Edit,Write,Glob,Grep,mcp__ctx-compile", "--settings", settings];
  o.model && args.push("--model", o.model), o.maxUsd && args.push("--max-budget-usd", String(o.maxUsd));
  let quoted = (a) => `"${a.replace(/"/g, "")}"`;
  return new Promise((resolve) => {
    let p = spawn(shell2 ? quoted(file) : file, shell2 ? args.map(quoted) : args, { cwd, shell: shell2, stdio: ["pipe", "pipe", "pipe"], windowsHide: !0, timeout: TASK_TIMEOUT_MS }), out = "", err = "";
    p.stdout.on("data", (d) => out += d), p.stderr.on("data", (d) => err += d), p.stdin.on("error", () => {
    }), p.on("error", (e) => resolve(`could not start ${o.claude}: ${e.message}`)), p.on("close", () => resolve(out || err)), p.stdin.end(o.task);
  });
}
async function prove(repo, o) {
  let root = path.resolve(repo), work = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-prove-")), runs = [], settings = path.join(work, "settings.json");
  await fs.writeFile(settings, JSON.stringify({ enableAllProjectMcpServers: !0 }));
  try {
    for (let i = 0; i < o.runs * 2; i++) {
      let arm = [0, 3].includes(i % 4) ? "without" : "with", dir = path.join(work, `${i}`);
      await makeCopy(root, dir, o.ref), await linkLibraries(root, dir), arm === "with" && (await runSetup(dir, { dryRun: !1, hooks: !0, statusLine: !1, panel: !1 }), o.off?.length && await switchOff(dir, o.off, os.homedir()), await git(dir, "add", "-A"), await git(dir, "-c", "user.name=prove", "-c", "user.email=prove@localhost", "commit", "-q", "--allow-empty", "-m", "Set up CTXbuddy")), o.onStep?.(`run ${i + 1} of ${o.runs * 2}, ${arm} CTXbuddy`);
      let result = readAnswer(await askClaude(o, dir, settings));
      if (result.failed && runs.length === 0 && result.sent === 0)
        throw new Error(`Claude could not start the task: ${result.failed}`);
      if (o.hidden)
        for (let f of o.hidden.files)
          await fs.mkdir(path.dirname(path.join(dir, f)), { recursive: !0 }), await fs.writeFile(path.join(dir, f), (await run("git", ["-C", root, "show", `${o.hidden.commit}:${f}`], { encoding: "buffer", maxBuffer: 1 << 26 })).stdout);
      let right = o.check ? await shell(o.check, dir, CHECK_TIMEOUT_MS) : null;
      runs.push({ arm, ...result, right }), o.onStep?.(`  ${result.sent.toLocaleString("en-US")} tokens sent, $${result.cost.toFixed(3)}, ${result.turns} turns, result ${right === null ? "not checked" : right ? "right" : "wrong"}`);
    }
    return judge(runs);
  } finally {
    await removeCopies(work);
  }
}
async function removeCopies(work) {
  for (let copy of await fs.readdir(work).catch(() => []))
    for (let name of ["node_modules", ".venv", "vendor"]) {
      let link = path.join(work, copy, name);
      (await fs.lstat(link).catch(() => null))?.isSymbolicLink() && await fs.unlink(link);
    }
  await fs.rm(work, { recursive: !0, force: !0, maxRetries: 5, retryDelay: 300 }).catch(() => {
  });
}
function formatProof(p) {
  let n = (v) => Math.round(v).toLocaleString("en-US"), share = (v, digits) => `${Math.abs(v * 100).toFixed(digits)}% ${v < 0 ? "more" : "less"}`, row = (name, c, show) => `  ${name.padEnd(22)} ${show(c.without).padStart(12)} ${show(c.with).padStart(12)}   ${share(c.saved, 1)}${c.range ? ` (${share(c.range[0], 0)} to ${share(c.range[1], 0)})` : ""}`, right = (arm) => {
    let all = p.runs.filter((r) => r.arm === arm);
    return `${all.filter((r) => !r.failed && r.right !== !1).length} of ${all.length}`;
  }, checked = p.runs.some((r) => r.right !== null);
  return [
    `${p.verdict}: ${p.why}`,
    "",
    `  ${"Average per run".padEnd(22)} ${"without".padStart(12)} ${"with".padStart(12)}`,
    row("Tokens sent", p.sent, n),
    row("Cost, list prices", p.cost, (v) => `$${v.toFixed(3)}`),
    `  ${(checked ? "Right results" : "Finished (no check)").padEnd(22)} ${right("without").padStart(12)} ${right("with").padStart(12)}`,
    "",
    "The numbers come from Claude Code's own answer. In brackets: the range that holds in 95 of 100 such measurements."
  ].join(`
`);
}
export {
  compare,
  formatProof,
  fromCommit,
  judge,
  prove,
  readAnswer
};
