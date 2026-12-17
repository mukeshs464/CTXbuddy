#!/usr/bin/env node
import path from "node:path";
import { ContextCompiler } from "@ctx-compile/compiler";
import { isValidInitTarget, runInit, type InitTarget } from "./init.js";
import { APPROVAL_FILE, writeApproval } from "./devbuddy.js";

function parseCompileArgs(argv: string[]): {
  repo: string;
  task: string;
  budget: number;
  json: boolean;
} {
  let repo = process.cwd();
  let task = "";
  let budget = 4000;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--repo" || arg === "-r") && argv[i + 1]) {
      repo = argv[++i];
    } else if ((arg === "--task" || arg === "-t") && argv[i + 1]) {
      task = argv[++i];
    } else if ((arg === "--budget" || arg === "-b") && argv[i + 1]) {
      budget = Number(argv[++i]) || 4000;
    } else if (arg === "--json") {
      json = true;
    }
  }

  return { repo: path.resolve(repo), task, budget, json };
}

function parseInitArgs(argv: string[]): {
  target?: InitTarget;
  dryRun: boolean;
  configPath?: string;
  installRuleRepoPath?: string;
  json: boolean;
  help: boolean;
} {
  let target: InitTarget | undefined;
  let dryRun = false;
  let configPath: string | undefined;
  let installRuleRepoPath: string | undefined;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if ((arg === "--target" || arg === "-t") && argv[i + 1]) {
      const val = argv[++i].toLowerCase();
      if (!isValidInitTarget(val)) {
        throw new Error(
          `Unknown --target "${val}". Expected: antigravity | claude | cursor | all`
        );
      }
      target = val;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--config-path" && argv[i + 1]) {
      configPath = argv[++i];
    } else if (arg === "--install-rule") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        installRuleRepoPath = argv[++i];
      } else {
        installRuleRepoPath = process.cwd();
      }
    } else if (arg === "--json") {
      json = true;
    } else if (arg === "--help" || arg === "-h") {
      help = true;
    }
  }

  return { target, dryRun, configPath, installRuleRepoPath, json, help };
}

async function handleInitCommand(argv: string[]): Promise<void> {
  const parsed = parseInitArgs(argv);
  if (parsed.help) {
    console.log(
      [
        "Usage: ctx-compile init [options]",
        "",
        "Automatically registers the ctx-compile MCP server in AI coding agent configs.",
        "",
        "Options:",
        "  --target <antigravity|claude|cursor|all>  Client(s) to configure (default: all)",
        "  --config-path <path>                      Explicit config JSON file path",
        "  --install-rule [repoPath]                 Write .agents/rules/ctx-compile.md into repo",
        "  --dry-run                                 Preview changes without writing files",
        "  --json                                    Output structured JSON summary",
      ].join("\n")
    );
    return;
  }

  const summary = await runInit({
    target: parsed.target,
    dryRun: parsed.dryRun,
    configPath: parsed.configPath,
    installRuleRepoPath: parsed.installRuleRepoPath,
  });

  if (parsed.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log(
    summary.dryRun
      ? "[ctx-compile init] Dry run — no files were modified:"
      : "[ctx-compile init] MCP server configured:"
  );
  console.log(`  Server entrypoint: ${summary.mcpServerDistPath}`);
  for (const res of summary.results) {
    const backupNote = res.backupPath ? ` (backup: ${res.backupPath})` : "";
    console.log(
      `  - ${res.target}: ${res.action} -> ${res.configPath}${backupNote}`
    );
  }
  if (summary.ruleResult) {
    console.log(
      `  - agent rule: ${summary.ruleResult.action} -> ${summary.ruleResult.rulePath}`
    );
    console.log(
      `  - GEMINI.md: updated -> ${summary.ruleResult.geminiMdPath}`
    );
  }
}

/** `ctx-compile approve`: the person's go-ahead for diagnose / prove_fix load runs (written to .perf/approval.json). */
async function handleApproveCommand(argv: string[]): Promise<void> {
  let repo = process.cwd();
  let hours = 8;
  const endpoints: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if ((a === "--repo" || a === "-r") && argv[i + 1]) repo = argv[++i];
    else if (a === "--endpoint" && argv[i + 1]) endpoints.push(argv[++i]);
    else if (a === "--hours" && argv[i + 1]) hours = Number(argv[++i]);
    else throw new Error(`approve: unexpected argument ${a}`);
  }
  const approval = await writeApproval(path.resolve(repo), endpoints, hours);
  console.log(`[ctx-compile approve] ${APPROVAL_FILE}: ${approval.endpoints.join(", ")} until ${approval.expiresAt}`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv[0] === "init") {
    await handleInitCommand(argv.slice(1));
    return;
  }

  if (argv[0] === "approve") {
    await handleApproveCommand(argv.slice(1));
    return;
  }

  const { repo, task, budget, json } = parseCompileArgs(argv);
  if (!task) {
    console.error(
      [
        "Usage:",
        '  ctx-compile --repo <path> --task "<coding task>" [--budget 4000] [--json]',
        "  ctx-compile init [--target antigravity|claude|cursor|all] [--dry-run] [--config-path <path>]",
        '  ctx-compile approve [--repo <path>] --endpoint "<METHOD> <path>|*" [--endpoint ...] [--hours 8]',
      ].join("\n")
    );
    process.exit(1);
  }

  const compiler = new ContextCompiler();
  const result = await compiler.compile(repo, {
    task,
    tokenBudget: budget,
  });

  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  console.log(result.formattedPacket);
  console.log("\n---");
  console.log(
    `Compiled ${result.items.length} symbols in ${result.compileTimeMs}ms | ` +
      `Used ${result.usedTokens} tok vs ${result.rawBaselineTokens} raw tok ` +
      `(saved ${result.tokensSaved} tok / ${result.savingsPercent}%) | ` +
      `Complexity: ${result.metrics.complexityScore} (${result.metrics.recommendedModelTier})`
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
