// packages/mcp-server/dist/hookLogic.js
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentName, IS_PLUGIN, RULES, RULES_START } from "./rules.js";
var HOOK_PATH = fileURLToPath(new URL("./hook.js", import.meta.url)), MAX_HINT_SYMBOLS = 6, CHECK_TOOL = /^mcp__.+__check_app/, STARTS_CHECK = /\bconsistency["'`]*\s+["'`]*(?:check|try|normal)\b|\bremembered\.json|[\\/]checks[\\/]check-(?:try|run)-/i, WRITES_FILE = /^(?:Write|Edit|MultiEdit|NotebookEdit)$/, MATCHED_PATH = /^(?:[A-Za-z]:)?[^:\n]+(?=[:-]\d+[:-])/gm, DIRECT_ORDER = new RegExp([
  String.raw`\b(?:compile_context|expand_symbols|file_outline|find_references|find_symbol|change_code|edit_symbol|rename_symbol|route_step|diagnose tool|sustain tool|prove_fix|job_status|read_evidence)\b`,
  String.raw`^\s*(?:run|execute)?:?\s*[\x60$>]?\s*(?:node|npm|npx|pnpm|yarn|git|docker|python3?|pip|java|mvnw?|curl|cd|ls)\s+(?:-|"|\S*[./\\]\S|(?:run|test|start|build|install|ci|status|log|diff|add|commit|push|pull|checkout|clone|compose|ps)\b)`
].join("|"), "i");
async function buildIndex(repo) {
  let { ContextCompiler } = await import("../../compiler/dist/index.js");
  await new ContextCompiler({ diskCache: !0 }).indexRepo(repo);
}
async function chatSize(log) {
  let file = log ? await fs.open(log).catch(() => null) : null;
  if (!file)
    return 0;
  try {
    let { size } = await file.stat(), { buffer, bytesRead } = await file.read({ buffer: Buffer.alloc(Math.min(size, 3e5)), position: Math.max(0, size - 3e5) });
    for (let line of buffer.toString("utf-8", 0, bytesRead).split(`
`).reverse())
      if (line.includes('"usage"'))
        try {
          let { isSidechain, message } = JSON.parse(line), u = message?.usage;
          if (u && !isSidechain && message.model !== "<synthetic>")
            return (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
        } catch {
        }
    return 0;
  } finally {
    await file.close();
  }
}
async function promptHint(prompt, cwd, log) {
  if (/^\s*[/!#<]/.test(prompt) || prompt.trim().split(/\s+/).length < 4 || DIRECT_ORDER.test(prompt))
    return null;
  let { ContextCompiler, hasDiskIndex, queryWords } = await import("../../compiler/dist/index.js");
  if (!await hasDiskIndex(cwd)) {
    let { spawn } = await import("node:child_process");
    return spawn(process.execPath, [HOOK_PATH, "--index", path.resolve(cwd)], {
      cwd: os.homedir(),
      // a process locks its folder on Windows
      detached: !0,
      stdio: "ignore",
      windowsHide: !0
    }).unref(), null;
  }
  let result = await new ContextCompiler({ diskCache: !0 }).compile(cwd, {
    task: prompt.slice(0, 1500),
    tokenBudget: 1500
  }), enough = Math.min(2, queryWords(prompt).size / 5);
  if (!result.items.some((i) => i.named || i.matched?.length && i.matched.length >= enough))
    return null;
  let relevant = result.items.slice(0, MAX_HINT_SYMBOLS), { routeStep } = await import("../../compiler/dist/stepRouter.js"), route = routeStep({
    task: prompt,
    complexity: result.metrics.complexityScore,
    codeTokens: result.rawBaselineTokens,
    chatTokens: await chatSize(log)
  }), where = route.agent ? `${route.tier === "mid" ? "this chat's" : route.tier} model${route.effort === "medium" ? "" : `, ${route.effort} effort`} (subagent ${agentName(route.agent)}${/long/.test(route.reason) ? "; this chat is long, so tell it all it must know" : ""})` : "small job, stay in this chat";
  return [
    `CTXbuddy: ${route.step} step -> ${where}.`,
    `Likely code: ${relevant.map((i) => `${i.filePath}:${i.startLine} ${i.name}`).join("; ")}.`,
    "compile_context gives their code in one call. Read any file it leaves out, and always read what you will change."
  ].join(`
`);
}
var textOf = (file) => fs.readFile(file, "utf-8").catch(() => ""), hasOwnHooks = async (cwd) => /mcp-server[\\/]+dist[\\/]+hook\.js/.test(await textOf(path.join(cwd, ".claude", "settings.local.json"))), deny = (why) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why }
});
async function handleHook(input) {
  let event = input.hook_event_name, cwd = input.cwd ?? process.cwd();
  if (event === "PreToolUse") {
    let tool = input.tool_name ?? "";
    if (WRITES_FILE.test(tool)) {
      let file = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
      if (typeof file != "string")
        return null;
      let { keptFile } = await import("./askPerson.js");
      return keptFile(path.resolve(cwd, file)) ? deny("This file belongs to DevBuddy's question to the person, so Claude can't change it.") : null;
    }
    let command2 = input.tool_input?.command;
    if (typeof command2 == "string" && STARTS_CHECK.test(command2))
      return deny("A check of the app needs a yes on DevBuddy's page, so it can't be started, and its files can't be changed, from here. Use DevBuddy's check_app tools, or let the person run this command in their own terminal.");
  }
  if (IS_PLUGIN && await hasOwnHooks(cwd))
    return null;
  if (event === "UserPromptSubmit") {
    let hint = await promptHint(input.prompt ?? "", cwd, input.transcript_path);
    return hint ? { hookSpecificOutput: { hookEventName: event, additionalContext: hint } } : null;
  }
  if (event === "SessionStart") {
    if (input.session_id && (input.source === "compact" || input.source === "clear")) {
      let { forgetChat } = await import("./chatMemory.js");
      await forgetChat(input.session_id);
    }
    return !IS_PLUGIN || input.source === "resume" || (await textOf(path.join(cwd, "CLAUDE.md"))).includes(RULES_START) ? null : { hookSpecificOutput: { hookEventName: event, additionalContext: RULES } };
  }
  if (event === "PostToolUse")
    return afterTool(input, cwd);
  let command = input.tool_input?.command;
  if (event === "PreToolUse" && typeof command == "string") {
    if (input.tool_input?.run_in_background)
      return null;
    let [{ ownFilters }, { wrapCommand }] = await Promise.all([import("./filters.js"), import("./wrapScript.js")]), wrapped = wrapCommand(command, input.tool_name, await ownFilters(cwd).catch(() => []));
    return wrapped ? {
      hookSpecificOutput: {
        hookEventName: event,
        updatedInput: { ...input.tool_input, command: wrapped }
      }
    } : null;
  }
  return null;
}
async function afterTool(input, cwd) {
  let tool = input.tool_name ?? "";
  if (CHECK_TOOL.test(tool))
    return null;
  let response = input.tool_response;
  if (!response || typeof response != "object")
    return null;
  let { shrinkFile, shrinkResult } = await import("./shrink.js"), call = { tool, input: input.tool_input ?? {}, cwd, session: input.session_id, agent: input.agent_id }, answer = (updatedToolOutput, additionalContext) => ({
    hookSpecificOutput: { hookEventName: "PostToolUse", updatedToolOutput, ...additionalContext ? { additionalContext } : {} }
  });
  if (Array.isArray(response)) {
    let only = response.length === 1 ? response[0] : null;
    if (only?.type !== "text" || typeof only.text != "string")
      return null;
    let text2 = await shrinkResult(call, only.text);
    return text2 === null ? null : answer([{ ...only, text: text2 }]);
  }
  if (tool === "Read") {
    let file = response.file;
    if (response.type !== "text" || typeof file?.content != "string" || !file.filePath)
      return null;
    let less = await shrinkFile(call, { ...file, filePath: file.filePath, content: file.content, startLine: file.startLine ?? 1, numLines: file.numLines ?? 0 });
    return less && answer({ ...response, file: less.file }, less.note);
  }
  if (tool === "Grep" && typeof response.content == "string") {
    let text2 = await shrinkResult(call, response.content.replace(MATCHED_PATH, (path2) => path2.replace(/\\/g, "/")));
    return text2 === null ? null : answer({ ...response, content: text2 });
  }
  if (tool === "Glob" && Array.isArray(response.filenames)) {
    let text2 = await shrinkResult(call, response.filenames.join(`
`).replace(/\\/g, "/"));
    return text2 === null ? null : answer({ ...response, filenames: [text2] });
  }
  if (typeof response.stdout != "string" || response.persistedOutputPath)
    return null;
  let text = await shrinkResult(call, response.stdout);
  return text === null ? null : answer({ ...response, stdout: text });
}
export {
  STARTS_CHECK,
  buildIndex,
  chatSize,
  handleHook
};
