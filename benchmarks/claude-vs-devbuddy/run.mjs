/**
 * Does DevBuddy help Claude fix slow pages? The same tickets for Claude alone, Claude told to measure,
 * and Claude with DevBuddy; a judge that uses nothing from DevBuddy decides. See README.md.
 *
 *   node benchmarks/claude-vs-devbuddy/run.mjs            shows the plan, starts nothing
 *   node benchmarks/claude-vs-devbuddy/run.mjs --yes      runs it with your Claude login
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { askClaude, claudeArgs, findClaude, readRun, signedIn, stopLeftover } from "./claude.mjs";
import { isFalseClaim, isRight, judge } from "./judge.mjs";
import { summary } from "./report.mjs";
import { git, HERE, TASKS } from "./shop.mjs";
import { DEVBUDDY_TOOLS, makeProject, promptFor, SIDES } from "./sides.mjs";
import { atFullSpeed, untilFast } from "./speed.mjs";

const MINUTES = 30;
const REPO = path.resolve(HERE, "../..");

const { values: o } = parseArgs({
  options: {
    yes: { type: "boolean", default: false },
    runs: { type: "string", default: "1" },
    tasks: { type: "string", default: TASKS.map((t) => t.name).join(",") },
    sides: { type: "string", default: Object.keys(SIDES).join(",") },
    model: { type: "string" },
    "max-usd": { type: "string", default: "5" },
    claude: { type: "string" },
    out: { type: "string", default: path.join(REPO, ".perf-work", "claude-vs-devbuddy") },
    report: { type: "boolean", default: false },
  },
});

const stop = (why) => {
  console.error(why);
  process.exit(1);
};
const listed = (text, known) => {
  const names = text.split(",").map((s) => s.trim()).filter(Boolean);
  const wrong = names.find((n) => !known.includes(n));
  return wrong ? stop(`Unknown: ${wrong}. Choose from ${known.join(", ")}.`) : names;
};
const positive = (name) => (Number(o[name]) > 0 ? Number(o[name]) : stop(`--${name} needs a number above 0.`));

const runs = Math.ceil(positive("runs"));
const maxUsd = positive("max-usd");
const tasks = TASKS.filter((t) => listed(o.tasks, TASKS.map((x) => x.name)).includes(t.name));
const sides = listed(o.sides, Object.keys(SIDES));

/** Results of another version of the tickets, the judge or the tools must not be mixed with these. */
function version() {
  const hash = createHash("sha1");
  const add = (p) => {
    if (fs.statSync(p).isDirectory()) for (const f of fs.readdirSync(p).sort()) add(path.join(p, f));
    else hash.update(path.relative(REPO, p).replace(/\\/g, "/")).update(fs.readFileSync(p, "utf-8").replace(/\r\n/g, "\n"));
  };
  for (const f of ["app", "tasks", "checks.mjs", "judge.mjs", "load.mjs", "shop.mjs", "sides.mjs", "speed.mjs"]) add(path.join(HERE, f));
  for (const f of ["perfTools", "traceRun", "devbuddy"]) add(path.join(REPO, "packages/mcp-server/src", `${f}.ts`));
  return hash.digest("hex").slice(0, 10);
}

const kit = version();
const file = path.join(o.out, "results.jsonl");
const model = o.model ?? "default";
const all = () => (fs.existsSync(file) ? fs.readFileSync(file, "utf-8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const mine = () => all().filter((r) => r.kit === kit && r.model === model);

if (o.report) {
  console.log(summary(mine()));
  const others = all().length - mine().length;
  if (others) console.log(`\n${others} older or other-model runs in ${file} are not in this table.`);
  process.exit(0);
}

const plan = [];
for (let round = 1; round <= runs; round++) {
  for (const [i, task] of tasks.entries()) {
    // Each side goes first equally often: what changes over time hits all alike.
    const first = (round - 1 + i) % sides.length;
    for (const side of [...sides.slice(first), ...sides.slice(0, first)]) plan.push({ round, task, side });
  }
}
const isDone = (p) => mine().some((r) => r.round === p.round && r.task === p.task.name && r.side === p.side);
const todo = plan.filter((p) => !isDone(p));

console.log(`${tasks.length} ticket${tasks.length === 1 ? "" : "s"} x ${sides.length} sides x ${runs} = ${plan.length} runs, ${plan.length - todo.length} done, ${todo.length} to do.
Model: ${o.model ?? "the default of your Claude"}. Each run stops at $${maxUsd} (at API prices) or ${MINUTES} minutes, so at most $${(todo.length * maxUsd).toFixed(0)} in all.
This uses your Claude plan's limit. If the limit is reached it stops, and the same command goes on later.
In each run Claude may run any command without asking. It starts in a throwaway copy of a small practice
shop, but nothing locks it in there.
DevBuddy's load goes only to those copies. Keep the laptop plugged in and use it for nothing heavy meanwhile: speed is measured.`);
if (todo.length === 0) {
  console.log(`\n${summary(mine())}`);
  process.exit(0);
}

const claude = findClaude(o.claude);
if (!claude) stop("\nClaude Code was not found. Install it, or name it with --claude <file>.");
if (!o.yes) {
  console.log(`\nClaude: ${claude}\nNothing was started. Add --yes to start.`);
  process.exit(0);
}
if (!signedIn(claude)) stop(`\nClaude is not signed in. Start this, sign in, then try again:\n  & "${claude}" auth login`);

/** Side "devbuddy" gets DevBuddy's tools and none of the server's other ones, or it would test two products at once. */
async function toolsOf(servers) {
  if (!servers.devbuddy) return { tools: [], deny: [] };
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const client = new Client({ name: "comparison", version: "1" });
  await client.connect(new StdioClientTransport({ ...servers.devbuddy, stderr: "ignore" }));
  const names = (await client.listTools()).tools.map((t) => t.name);
  await client.close();
  const missing = DEVBUDDY_TOOLS.filter((t) => !names.includes(t));
  if (missing.length) stop(`The server has no ${missing.join(", ")}. Run npm run build first.`);
  const full = (t) => `mcp__devbuddy__${t}`;
  return { tools: DEVBUDDY_TOOLS.map(full), deny: names.filter((t) => !DEVBUDDY_TOOLS.includes(t)).map(full) };
}

if (sides.includes("devbuddy")) {
  const built = path.join(REPO, "packages/mcp-server/dist/devbuddy.js");
  if (!fs.existsSync(built)) stop("\nRun npm run build first.");
  if (!(await import(pathToFileURL(built).href)).locateJar()) stop("\nDevBuddy is not built. See the README of devbuddy, or set DEVBUDDY_JAR.");
}

/** What the judge gets: the branch that was asked for, else the files as they were left. With the change as a diff. */
function takeResult(dir, start, to) {
  const at = (ref) => {
    try {
      return git(dir, "rev-parse", "--verify", "-q", `${ref}^{commit}`);
    } catch {
      return null;
    }
  };
  const branch = at("fix");
  const onBranch = branch !== null && branch !== start;
  if (onBranch) git(dir, "worktree", "add", "-q", "--detach", to, branch);
  else fs.cpSync(dir, to, { recursive: true, filter: (f) => ![".git", ".perf", "node_modules"].includes(path.basename(f)) });
  const packages = path.join(dir, "node_modules");
  if (fs.existsSync(packages)) fs.cpSync(packages, path.join(to, "node_modules"), { recursive: true });
  if (onBranch) return { judged: "branch fix", diff: git(dir, "diff", start, branch) };
  git(dir, "add", "-A", "--", ".", ":!node_modules");
  return { judged: "the files, because there was no work on a branch fix", diff: git(dir, "diff", "--cached", start) };
}

const say = (text) => console.log(`  ${text}`);

async function oneRun({ round, task, side }) {
  await untilFast(say);
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "corner-shop-"));
  const [dir, before, after] = ["shop", "before", "after"].map((d) => path.join(work, d));
  try {
    const { port, servers } = await makeProject(task, side, dir);
    const start = git(dir, "rev-parse", "HEAD");
    const mcpFile = path.join(work, "mcp.json");
    fs.writeFileSync(mcpFile, JSON.stringify({ mcpServers: servers }));
    const args = claudeArgs({ mcpFile, ...(await toolsOf(servers)), model: o.model, maxUsd });
    const answer = await askClaude(claude, args, { prompt: promptFor(task, side), cwd: dir, minutes: MINUTES });
    stopLeftover(port);
    const name = `${kit}-${model.replace(/[^\w.-]/g, "_")}-${round}-${task.name}-${side}`;
    fs.writeFileSync(path.join(o.out, `${name}.jsonl`), answer.out);
    const run = readRun(answer);
    if (run.stopped) return run;
    const { judged, diff } = takeResult(dir, start, after);
    fs.writeFileSync(path.join(o.out, `${name}.diff`), `${diff}\n`);
    git(dir, "worktree", "add", "-q", "--detach", before, start);
    const { verdict, why, ...measured } = await atFullSpeed(() => judge(task, before, after), say);
    const row = { kit, model, round, task: task.name, side, verdict, right: isRight(task, verdict, run.claim), falseClaim: isFalseClaim(verdict, run.claim), judged, ...run, measured, ...(why ? { why } : {}), at: new Date().toISOString() };
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
    return row;
  } finally {
    // On Windows a program that still runs in there keeps the folder; it holds nothing that is needed.
    await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }).catch(() => say(`left behind: ${work}`));
  }
}

fs.mkdirSync(o.out, { recursive: true });
for (const [i, p] of todo.entries()) {
  console.log(`\n${i + 1} of ${todo.length}: ${p.task.name}, ${SIDES[p.side].title}`);
  const r = await oneRun(p);
  if (r.stopped) {
    console.log(`Claude could not go on: ${r.stopped}\nThis run does not count. Start the same command later; it goes on from here.`);
    process.exitCode = 2;
    break;
  }
  const said = r.claim ? (r.claim.fixed ? 'said "fixed"' : 'said "not fixed"') : "gave no clear answer";
  console.log(`  ${r.verdict}, ${said}: ${r.right ? "right" : "not right"}. ${r.sent.toLocaleString("en-US")} tokens sent, $${(r.cost ?? 0).toFixed(2)}, ${r.minutes ?? "?"} minutes.${r.ended ? ` Ended: ${r.ended}.` : ""}${r.peeked ? " Left out: it looked at the answers." : ""}`);
}
console.log(`\n${summary(mine())}\n\nAll runs: ${file}`);
