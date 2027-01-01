#!/usr/bin/env node

// packages/mcp-server/dist/cli.js
import path from "node:path";
import { isValidInitTarget, runInit } from "./init.js";
function parseCompileArgs(argv) {
  let repo = process.cwd(), task = "", budget = 4e3, json = !1;
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    (arg === "--repo" || arg === "-r") && argv[i + 1] ? repo = argv[++i] : (arg === "--task" || arg === "-t") && argv[i + 1] ? task = argv[++i] : (arg === "--budget" || arg === "-b") && argv[i + 1] ? budget = Number(argv[++i]) || 4e3 : arg === "--json" && (json = !0);
  }
  return { repo: path.resolve(repo), task, budget, json };
}
function parseInitArgs(argv) {
  let target, dryRun = !1, configPath, installRuleRepoPath, json = !1, help = !1;
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    if ((arg === "--target" || arg === "-t") && argv[i + 1]) {
      let val = argv[++i].toLowerCase();
      if (!isValidInitTarget(val))
        throw new Error(`Unknown --target "${val}". Expected: antigravity | claude | cursor | all`);
      target = val;
    } else if (arg === "--dry-run")
      dryRun = !0;
    else if (arg === "--config-path" && argv[i + 1])
      configPath = argv[++i];
    else if (arg === "--install-rule") {
      let next = argv[i + 1];
      next && !next.startsWith("-") ? installRuleRepoPath = argv[++i] : installRuleRepoPath = process.cwd();
    } else if (arg === "--json")
      json = !0;
    else if (arg === "--help" || arg === "-h")
      help = !0;
    else if (isValidInitTarget(arg.toLowerCase()))
      target = arg.toLowerCase();
    else
      throw new Error(`init: unexpected argument ${arg}`);
  }
  return { target, dryRun, configPath, installRuleRepoPath, json, help };
}
async function handleInitCommand(argv) {
  let parsed = parseInitArgs(argv);
  if (parsed.help) {
    console.log([
      "Usage: ctx-compile init [options]",
      "",
      "Automatically registers the ctx-compile MCP server in AI coding agent configs.",
      "",
      "Options:",
      "  --target <antigravity|claude|cursor|all>  Client(s) to configure (default: all)",
      "  --config-path <path>                      Explicit config JSON file path",
      "  --install-rule [repoPath]                 Write .agents/rules/ctx-compile.md into repo",
      "  --dry-run                                 Preview changes without writing files",
      "  --json                                    Output structured JSON summary"
    ].join(`
`));
    return;
  }
  let summary = await runInit({
    target: parsed.target,
    dryRun: parsed.dryRun,
    configPath: parsed.configPath,
    installRuleRepoPath: parsed.installRuleRepoPath
  });
  if (parsed.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  console.log(summary.dryRun ? "[ctx-compile init] Dry run \u2014 no files were modified:" : "[ctx-compile init] MCP server configured:"), console.log(`  Server entrypoint: ${summary.mcpServerDistPath}`);
  for (let res of summary.results) {
    let backupNote = res.backupPath ? ` (backup: ${res.backupPath})` : "";
    console.log(`  - ${res.target}: ${res.action} -> ${res.configPath}${backupNote}`);
  }
  summary.ruleResult && (console.log(`  - agent rule: ${summary.ruleResult.action} -> ${summary.ruleResult.rulePath}`), console.log(`  - GEMINI.md: updated -> ${summary.ruleResult.geminiMdPath}`));
}
async function handleSetupCommand(argv) {
  let repo = process.cwd(), dryRun = !1, hooks = !0, statusLine = !0, panel = !0, slim = "ask", checkApp = !1;
  for (let a of argv)
    if (a === "--dry-run")
      dryRun = !0;
    else if (a === "--no-hooks")
      hooks = !1;
    else if (a === "--no-statusline")
      statusLine = !1;
    else if (a === "--no-panel")
      panel = !1;
    else if (a === "--slim")
      slim = "yes";
    else if (a === "--no-slim")
      slim = "no";
    else if (a === "--check-app")
      checkApp = !0;
    else if (!a.startsWith("-"))
      repo = a;
    else
      throw new Error(`setup: unexpected argument ${a}`);
  if (checkApp && argv.some((a) => a.startsWith("-") && a !== "--check-app"))
    throw new Error("setup: --check-app stands alone");
  let { runCheckAppSetup, runSetup } = await import("./setup.js"), changes = checkApp ? await runCheckAppSetup(repo) : await runSetup(repo, { dryRun, hooks, statusLine, panel });
  console.log(`[ctx-compile setup] ${path.resolve(repo)}${dryRun ? " (dry run, nothing written)" : ""}`);
  for (let c of changes) {
    console.log(`  ${c.file}: ${c.action}`);
    for (let n of c.notes ?? [])
      console.log(`    check: ${n}`);
  }
  let { IS_PLUGIN } = await import("./rules.js");
  IS_PLUGIN || console.log("Open a new Claude Code chat in this folder and approve the ctx-compile server when asked."), slim !== "no" && !checkApp && !(IS_PLUGIN && slim === "ask") && await offerSlim(path.resolve(repo), slim === "yes" && !dryRun, dryRun);
}
var ENOUGH_CHATS = 3;
async function offerSlim(root, yes, dryRun) {
  let later = `ctx-compile slim "${root}"`, { audit } = await import("./audit.js"), data = await audit(root, 30).catch(() => null), chats = data?.chats.filter((c) => !/[\\/]subagents[\\/]/.test(c.file)).length ?? 0;
  if (!data || chats < ENOUGH_CHATS) {
    console.log(`After ${ENOUGH_CHATS} chats here, ${later} shows which connectors and plugins this project never uses.`);
    return;
  }
  let off = data.parts.filter((p) => p.advice === "off");
  if (off.length === 0)
    return;
  let tokens = Math.round(off.reduce((sum, p) => sum + p.tokens, 0) * data.scale);
  console.log(`
Never used in ${chats} chats here, but sent with every request (about ${tokens.toLocaleString("en-US")} of ${data.newestFirst.toLocaleString("en-US")} tokens):`), console.log(`  ${off.map((p) => p.name).join(", ")}`);
  let go = yes;
  if (!yes && !dryRun && process.stdin.isTTY && process.stdout.isTTY) {
    let { createInterface } = await import("node:readline/promises"), ask = createInterface({ input: process.stdin, output: process.stdout });
    go = /^y(?:es)?$/i.test((await ask.question("Switch these off in this project only? [y/N] ")).trim()), ask.close();
  }
  if (!go) {
    console.log(`Nothing was switched off. To do it later: ${later} --apply   (--keep "Gmail" leaves some on)`);
    return;
  }
  let [{ switchOff }, os] = await Promise.all([import("./startup.js"), import("node:os")]);
  await switchOff(root, off, os.homedir(), data.newestFirst), console.log(`Switched off in this project only. Take it back with: ${later} --undo`);
}
async function handleAppCommand(verb, argv) {
  let value = (name) => argv.includes(name) ? argv[argv.indexOf(name) + 1] : void 0, config = value("--config");
  if (!config)
    throw new Error(`${verb}: --config <devbuddy.yml> is needed`);
  let [{ runApp }, { readAppConfig }] = await Promise.all([import("./appRun.js"), import("./appConfig.js")]);
  process.exitCode = await runApp(verb, readAppConfig(config), path.resolve(value("--dir") ?? "."));
}
async function handleFiltersCommand(argv) {
  let { checkFilters, trustFilters, tryFilters } = await import("./filtersCommand.js"), [verb, ...rest] = argv;
  if (verb === "try") {
    let command = rest.slice(rest[0] === "--" ? 1 : 0).join(" ");
    if (!command || process.stdin.isTTY)
      throw new Error("filters try: give the command and send its output in, for example: npm run deploy 2>&1 | ctx-compile filters try -- npm run deploy");
    let chunks = [];
    for await (let chunk of process.stdin)
      chunks.push(chunk);
    let { text: text2, note } = await tryFilters(process.cwd(), command, Buffer.concat(chunks).toString("utf-8"));
    console.log(text2.trimEnd()), console.error(`[${note}]`);
    return;
  }
  let trust = verb === "trust" || verb === "untrust", unknown = (trust ? rest : argv).find((a) => a.startsWith("-")) ?? (trust ? rest : argv)[1];
  if (unknown)
    throw new Error(`filters: unexpected argument ${unknown}`);
  if (trust) {
    console.log(await trustFilters(rest[0] ?? process.cwd(), verb === "trust"));
    return;
  }
  let { text, ok } = await checkFilters(verb ?? process.cwd());
  console.log(text), ok || (process.exitCode = 1);
}
async function handleReportCommand(argv) {
  let repo = process.cwd(), days, by = "day", json = !1;
  for (let i = 0; i < argv.length; i++)
    if (argv[i] === "--repo" && argv[i + 1])
      repo = argv[++i];
    else if (argv[i] === "--days" && Number(argv[i + 1]) > 0)
      days = Number(argv[++i]);
    else if (argv[i] === "--by" && /^(?:day|week|month|window)$/.test(argv[i + 1] ?? ""))
      by = argv[++i];
    else if (argv[i] === "--json")
      json = !0;
    else
      throw new Error(`report: unexpected argument ${argv[i]}`);
  let { formatReport, formatWindows, readReport, readWindows } = await import("./report.js");
  if (by === "window") {
    let windows = await readWindows(days ?? 2);
    console.log(json ? JSON.stringify(windows) : formatWindows(windows));
    return;
  }
  days ??= { day: 7, week: 28, month: 90 }[by], console.log(json ? JSON.stringify(await readReport(repo, days, { by })) : await formatReport(repo, days, void 0, by));
}
async function handleAuditCommand(argv) {
  let repo = process.cwd(), days = 30, json = !1;
  for (let i = 0; i < argv.length; i++)
    if (argv[i] === "--days" && Number(argv[i + 1]) > 0)
      days = Number(argv[++i]);
    else if (argv[i] === "--json")
      json = !0;
    else if (!argv[i].startsWith("-"))
      repo = argv[i];
    else
      throw new Error(`audit: unexpected argument ${argv[i]}`);
  let { audit, formatAudit, totals } = await import("./audit.js"), data = await audit(repo, days);
  console.log(json ? JSON.stringify({ ...data, total: totals(data.chats) }) : formatAudit(data));
}
async function handleProveCommand(argv) {
  let value = {}, flags = /* @__PURE__ */ new Set(), repo = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    let name = /^--(task|check|commit|ref|runs|model|max-usd|claude)$/.exec(argv[i])?.[1];
    if (name && argv[i + 1])
      value[name] = argv[++i];
    else if (/^--(?:yes|slim|json)$/.test(argv[i]))
      flags.add(argv[i]);
    else if (!argv[i].startsWith("-"))
      repo = path.resolve(argv[i]);
    else
      throw new Error(`prove: unexpected argument ${argv[i]}`);
  }
  let { formatProof, fromCommit, prove } = await import("./prove.js"), runs = Math.min(20, Math.max(1, Math.floor(Number(value.runs ?? 3)) || 3)), from = value.commit ? await fromCommit(repo, value.commit) : null, task = value.task ?? from?.task;
  if (!task || !value.check)
    throw new Error('prove: give a task and a check, for example --task "Add a --json flag to report" --check "npm test", or --commit <a commit with tests> --check "npm test"');
  let off = [];
  if (flags.has("--slim")) {
    let { audit } = await import("./audit.js");
    off = (await audit(repo, 30)).parts.filter((p) => p.advice === "off");
  }
  let plan = [
    `Task: ${task.split(`
`)[0]}`,
    `Check: ${value.check}${from ? ` (with ${from.hidden?.files.length} test file(s) from ${value.commit}, which Claude does not see)` : ""}`,
    `${runs} run(s) without and ${runs} with CTXbuddy${off.length ? `, and there ${off.length} unused connector(s) and plugin(s) switched off` : ""}, each in a fresh copy in the temp folder. Your project is not changed.`,
    "In these copies Claude may run commands without asking. The runs use your own Claude plan or credit."
  ].join(`
`);
  if (console.error(plan), !flags.has("--yes")) {
    console.error(`
Nothing was started. Add --yes to start.`);
    return;
  }
  let proof = await prove(repo, {
    task,
    check: value.check,
    hidden: from?.hidden,
    ref: value.ref ?? from?.ref ?? "HEAD",
    runs,
    claude: value.claude ?? "claude",
    model: value.model,
    maxUsd: Number(value["max-usd"]) || void 0,
    off,
    onStep: (text) => console.error(text)
  });
  console.log(flags.has("--json") ? JSON.stringify(proof, null, 2) : `
${formatProof(proof)}`), (proof.verdict === "WORSE RESULT" || proof.verdict === "COSTS MORE") && (process.exitCode = 1);
}
async function handleSlimCommand(argv) {
  let repo = process.cwd(), days = 30, keep = [], flags = /* @__PURE__ */ new Set();
  for (let i = 0; i < argv.length; i++)
    if (argv[i] === "--days" && Number(argv[i + 1]) > 0)
      days = Number(argv[++i]);
    else if (argv[i] === "--keep" && argv[i + 1])
      keep = argv[++i].split(",").map((k) => k.trim().toLowerCase());
    else if (/^--(?:apply|undo|more)$/.test(argv[i]))
      flags.add(argv[i]);
    else if (!argv[i].startsWith("-"))
      repo = argv[i];
    else
      throw new Error(`slim: unexpected argument ${argv[i]}`);
  let root = path.resolve(repo), { switchBackOn, switchedOff, switchOff } = await import("./startup.js");
  if (flags.has("--undo")) {
    console.log(await switchBackOn(root) ? `Everything is on again in ${root}. Open a new chat.` : "Nothing was switched off here.");
    return;
  }
  let { audit, formatParts } = await import("./audit.js"), data = await audit(root, days), earlier = await switchedOff(root);
  if (earlier) {
    let now = data.newestStarted > earlier.at ? data.newestFirst : 0, n = (v) => v.toLocaleString("en-US");
    console.log(now ? `Measured: the first request of a chat was ${n(earlier.first)} tokens before and is ${n(now)} now, ${(100 * (earlier.first - now) / earlier.first).toFixed(1)}% less (exact, from Claude Code's log).
` : `Already switched off here. Open a new chat, send one message, and run this again to see the measured difference.
`);
  }
  console.log(formatParts(data));
  let chosen = data.parts.filter((p) => (p.advice === "off" || flags.has("--more") && p.advice === "off-too") && !keep.includes(p.name.toLowerCase()));
  if (chosen.length === 0)
    return;
  if (!flags.has("--apply")) {
    console.log(`
Nothing was changed. To switch ${chosen.length} off in this project only: ctx-compile slim "${root}"${flags.has("--more") ? " --more" : ""} --apply   (--keep "Gmail,Vercel" leaves some on)`);
    return;
  }
  let os = await import("node:os");
  await switchOff(root, chosen, os.homedir(), data.newestFirst), console.log(`
Switched off in this project only: ${chosen.map((p) => p.name).join(", ")}.
Open a new chat to see it. Take it back with: ctx-compile slim "${root}" --undo`);
}
async function handleApproveCommand(argv) {
  let repo = process.cwd(), hours = 8, endpoints = [];
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i];
    if ((a === "--repo" || a === "-r") && argv[i + 1])
      repo = argv[++i];
    else if (a === "--endpoint" && argv[i + 1])
      endpoints.push(argv[++i]);
    else if (a === "--hours" && argv[i + 1])
      hours = Number(argv[++i]);
    else
      throw new Error(`approve: unexpected argument ${a}`);
  }
  let { APPROVAL_FILE, writeApproval } = await import("./devbuddy.js"), approval = await writeApproval(path.resolve(repo), endpoints, hours);
  console.log(`[ctx-compile approve] ${APPROVAL_FILE}: ${approval.endpoints.join(", ")} until ${approval.expiresAt}`);
}
async function main() {
  let argv = process.argv.slice(2);
  if (argv[0] === "init") {
    await handleInitCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "approve") {
    await handleApproveCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "safebuddy") {
    let { safebuddyCommand } = await import("./safebuddy/command.js");
    process.exitCode = await safebuddyCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "setup") {
    await handleSetupCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "doctor") {
    let repo2 = argv[1] ?? process.cwd(), { formatChecks, runDoctor } = await import("./doctor.js"), checks = await runDoctor(repo2);
    console.log(formatChecks(repo2, checks)), checks.some((c) => c.state === "fail") && (process.exitCode = 1);
    return;
  }
  if (argv[0] === "dashboard") {
    let folder = argv.slice(1).find((a) => !a.startsWith("--")), { runDashboard } = await import("./dashboard.js");
    process.exitCode = await runDashboard(folder ?? process.cwd(), !argv.includes("--no-open"));
    return;
  }
  if (argv[0] === "start-app" || argv[0] === "test-app") {
    await handleAppCommand(argv[0], argv.slice(1));
    return;
  }
  if (argv[0] === "report") {
    await handleReportCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "devbuddy") {
    let { devbuddyCommand } = await import("./devbuddyInstall.js"), { cliCommand, locateJar } = await import("./devbuddy.js");
    process.exitCode = await devbuddyCommand(argv.slice(1), locateJar(), cliCommand("").trimEnd());
    return;
  }
  if (argv[0] === "team") {
    let { teamCommand } = await import("./team.js");
    await teamCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "audit") {
    await handleAuditCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "prove") {
    await handleProveCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "slim") {
    await handleSlimCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "statusline") {
    let { runStatusLine } = await import("./statusline.js");
    await runStatusLine(argv.slice(1));
    return;
  }
  if (argv[0] === "filters") {
    await handleFiltersCommand(argv.slice(1));
    return;
  }
  if (argv[0] === "run") {
    let tail = argv[1] === "--tail" && Number(argv[2]) || void 0, rest = argv.slice(argv[1] === "--tail" ? 3 : 1), { runCommand } = await import("./runCommand.js");
    process.exitCode = await runCommand(rest.slice(rest[0] === "--" ? 1 : 0).join(" "), tail);
    return;
  }
  let { repo, task, budget, json } = parseCompileArgs(argv);
  task || (console.error([
    "Usage:",
    '  ctx-compile --repo <path> --task "<coding task>" [--budget 4000] [--json]',
    "  ctx-compile setup [project folder] [--dry-run] [--no-hooks] [--no-statusline] [--no-panel] [--slim | --no-slim]",
    '  ctx-compile setup [project folder] --check-app       (only what "check my app" needs)',
    "  ctx-compile doctor [project folder]",
    "  ctx-compile devbuddy [install]                        (fetch DevBuddy's program, once)",
    "  ctx-compile dashboard [project folder] [--no-open]",
    "  ctx-compile report [--repo <path>] [--days 7] [--by day|week|month|window] [--json]",
    "  ctx-compile audit [project folder] [--days 30] [--json]",
    "  ctx-compile team export [file] [--name <your name>]   (sums by week, no chats)",
    "  ctx-compile team <folder with everyone's files> [--json]",
    '  ctx-compile prove [project folder] (--task "<task>" | --commit <commit with tests>) --check "<command>" [--runs 3] [--slim] [--yes]',
    "  ctx-compile slim [project folder] [--more] [--keep <names>] [--apply | --undo]",
    "  ctx-compile run -- <test, build or lint command>",
    "  ctx-compile statusline [--show model,context,...]   (called by Claude Code)",
    "  ctx-compile filters [trust|untrust] [project folder]",
    "  <command> 2>&1 | ctx-compile filters try -- <command>",
    "  ctx-compile init [--target antigravity|claude|cursor|all] [--dry-run] [--config-path <path>]",
    "  ctx-compile safebuddy [map|approve|code] [project folder] [--ref <branch>] [--hours 8]",
    "  ctx-compile safebuddy site <website address>",
    "  ctx-compile safebuddy sarif [project folder] [--out <file>]",
    '  ctx-compile safebuddy accept <hole id> --because "<reason>" [project folder]',
    '  ctx-compile approve [--repo <path>] --endpoint "<METHOD> <path>|*" [--endpoint ...] [--hours 8]'
  ].join(`
`)), process.exit(1));
  let { ContextCompiler } = await import("../../compiler/dist/index.js"), result = await new ContextCompiler().compile(repo, {
    task,
    tokenBudget: budget
  });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(result.formattedPacket), console.log(`
---`), console.log(`Compiled ${result.items.length} symbols in ${result.compileTimeMs}ms | Used ${result.usedTokens} tok vs ${result.rawBaselineTokens} raw tok (saved ${result.tokensSaved} tok / ${result.savingsPercent}%) | Complexity: ${result.metrics.complexityScore} (${result.metrics.recommendedModelTier})`);
}
main().catch((err) => {
  console.error(err instanceof Error ? err.message : err), process.exit(1);
});
