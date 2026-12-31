// packages/mcp-server/dist/init.js
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
var RULE_BODY = '# CTX//COMPILE \u2014 Always-On AST Context Rule\n\nBefore running directory listings (`Get-ChildItem`), broad `grep`/`Select-String` searches, or reading multiple raw files to understand a task:\n1. **FIRST**, call the `ctx-compile` MCP tool `compile_context` (via `call_mcp_tool` with `ServerName: "ctx-compile"`, `ToolName: "compile_context"`, and `Arguments: { repoPath: "<workspace root>", task: "<concise task>", hints: ["<4 to 8 words you expect in the names of the code>"], tokenBudget: 2200, maxChars: 7200 }`).\n2. Read the returned inline multi-resolution AST packet (Full Body, Smart Skeleton, Signatures, Type Stubs).\n   If the answer is a list of likely places instead, call `compile_context` again with the ones that fit in `focusSymbols`, such as `["src/cart.ts:12"]`.\n3. Answer directly from the compiled packet when sufficient; if multiple summarized Tier 2/3 or omitted symbols need their full bodies, batch up to 6 expansions in a single round-trip via `expand_symbols` (via `call_mcp_tool` with `ServerName: "ctx-compile"`, `ToolName: "expand_symbols"`) instead of calling `read_file` repeatedly.', AGENT_RULE_CONTENT = `---
trigger: always_on
description: Use ctx-compile MCP compile_context first to reduce token waste and latency before exploring files manually.
---

${RULE_BODY}
`, GEMINI_START_MARKER = "<!-- ctx-compile:start -->", GEMINI_END_MARKER = "<!-- ctx-compile:end -->";
function mergeGeminiMdBlock(existing) {
  let block = `${GEMINI_START_MARKER}
${RULE_BODY}
${GEMINI_END_MARKER}`, startIdx = existing.indexOf(GEMINI_START_MARKER), endIdx = existing.indexOf(GEMINI_END_MARKER);
  if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
    let before = existing.slice(0, startIdx).trimEnd(), after = existing.slice(endIdx + GEMINI_END_MARKER.length).trimStart();
    return [before, block, after].filter(Boolean).join(`

`) + `
`;
  }
  let trimmed = existing.trimEnd();
  return trimmed ? `${trimmed}

${block}
` : `${block}
`;
}
async function installAgentRule(repoPath, dryRun = !1) {
  let absRepo = path.resolve(repoPath), rulePath = path.join(absRepo, ".agents", "rules", "ctx-compile.md"), geminiMdPath = path.join(absRepo, "GEMINI.md"), existed = !1;
  try {
    await fs.stat(rulePath), existed = !0;
  } catch {
    existed = !1;
  }
  if (dryRun)
    return {
      rulePath,
      geminiMdPath,
      action: existed ? "would_update" : "would_create"
    };
  await fs.mkdir(path.dirname(rulePath), { recursive: !0 }), await fs.writeFile(rulePath, AGENT_RULE_CONTENT, "utf-8");
  let existingGemini = "";
  try {
    existingGemini = await fs.readFile(geminiMdPath, "utf-8");
  } catch {
    existingGemini = "";
  }
  return await fs.writeFile(geminiMdPath, mergeGeminiMdBlock(existingGemini), "utf-8"), {
    rulePath,
    geminiMdPath,
    action: existed ? "updated" : "created"
  };
}
var VALID_TARGETS = /* @__PURE__ */ new Set([
  "antigravity",
  "claude",
  "cursor",
  "all"
]);
function isValidInitTarget(value) {
  return VALID_TARGETS.has(value);
}
function resolveMcpServerDistPath() {
  let currentFile = fileURLToPath(import.meta.url), currentDir = path.dirname(currentFile);
  return (path.basename(currentDir) === "src" ? path.resolve(currentDir, "..", "dist", "index.js") : path.resolve(currentDir, "index.js")).replace(/\\/g, "/");
}
function getDefaultConfigPaths(homeDir = os.homedir()) {
  return {
    antigravity: path.join(homeDir, ".gemini", "config", "mcp_config.json"),
    cursor: path.join(homeDir, ".cursor", "mcp.json"),
    claude: path.join(homeDir, ".claude.json")
  };
}
function isPlainObject(value) {
  return typeof value == "object" && value !== null && !Array.isArray(value);
}
async function applyToConfigFile(targetLabel, configPath, mcpEntry, dryRun) {
  let absConfigPath = path.resolve(configPath), existed = !1, existingData = {};
  try {
    let raw = await fs.readFile(absConfigPath, "utf-8");
    existed = !0;
    let trimmed = raw.trim();
    if (trimmed.length > 0) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (err) {
        let msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Cannot update ${absConfigPath}: file contains malformed JSON (${msg}). Fix the file manually before running ctx-compile init.`);
      }
      if (!isPlainObject(parsed))
        throw new Error(`Cannot update ${absConfigPath}: root JSON value must be an object.`);
      existingData = parsed;
    }
  } catch (err) {
    if (err?.code !== "ENOENT")
      throw err;
  }
  let existingServers = existingData.mcpServers;
  if (existingServers !== void 0 && !isPlainObject(existingServers))
    throw new Error(`Cannot update ${absConfigPath}: existing "mcpServers" field is not a JSON object.`);
  let merged = {
    ...existingData,
    mcpServers: {
      ...existingServers ?? {},
      "ctx-compile": mcpEntry
    }
  };
  if (dryRun)
    return {
      target: targetLabel,
      configPath: absConfigPath,
      existed,
      action: existed ? "would_update" : "would_create",
      backupPath: null,
      mcpEntry
    };
  await fs.mkdir(path.dirname(absConfigPath), { recursive: !0 });
  let backupPath = null;
  return existed && (backupPath = `${absConfigPath}.bak`, await fs.copyFile(absConfigPath, backupPath)), await fs.writeFile(absConfigPath, `${JSON.stringify(merged, null, 2)}
`, "utf-8"), {
    target: targetLabel,
    configPath: absConfigPath,
    existed,
    action: existed ? "updated" : "created",
    backupPath,
    mcpEntry
  };
}
async function runInit(options = {}) {
  let dryRun = !!options.dryRun, mcpServerDistPath = resolveMcpServerDistPath(), mcpEntry = {
    command: "node",
    args: [mcpServerDistPath]
  }, results = [];
  if (options.configPath) {
    let label = options.target ?? "custom";
    return results.push(await applyToConfigFile(label, options.configPath, mcpEntry, dryRun)), { mcpServerDistPath, dryRun, results };
  }
  let target = options.target ?? "all";
  if (!isValidInitTarget(target))
    throw new Error(`Invalid target "${String(target)}". Expected one of: antigravity, claude, cursor, all.`);
  let defaultPaths = getDefaultConfigPaths(options.homeDir), targetsToApply = target === "all" ? ["antigravity", "cursor", "claude"] : [target];
  for (let singleTarget of targetsToApply)
    results.push(await applyToConfigFile(singleTarget, defaultPaths[singleTarget], mcpEntry, dryRun));
  let ruleResult = options.installRuleRepoPath ? await installAgentRule(options.installRuleRepoPath, dryRun) : void 0;
  return { mcpServerDistPath, dryRun, results, ...ruleResult ? { ruleResult } : {} };
}
export {
  AGENT_RULE_CONTENT,
  getDefaultConfigPaths,
  installAgentRule,
  isValidInitTarget,
  resolveMcpServerDistPath,
  runInit
};
