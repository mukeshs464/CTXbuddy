// packages/mcp-server/dist/codeTools.js
import path from "node:path";
import { keptFile } from "./askPerson.js";
import { STARTS_CHECK } from "./hookLogic.js";
import { agentName } from "./rules.js";
import { changeCode, routeStep } from "../../compiler/dist/index.js";
import { z } from "../../vendor/zod.js";
var MAX_REFERENCES = 30;
function text(body, isError = !1) {
  return { content: [{ type: "text", text: body }], ...isError ? { isError } : {} };
}
function declaration(s) {
  let flat = (s.docComment ? s.signature.slice(s.docComment.length + 1) : s.signature).replace(/\s*\{ \/\* \.\.\. \*\/ \}$/, "").replace(/\s+/g, " ").trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}...` : flat;
}
var TEST_LIMIT_MS = 9 * 6e4, MAX_OUTPUT = 6e3;
async function runTests(command, folder) {
  let [{ isWrappable, runPlain }, { ownFilters }, { shrinkOutput }, { saveRawOutput }] = await Promise.all([
    import("./runCommand.js"),
    import("./filters.js"),
    import("./shrink.js"),
    import("./store.js")
  ]);
  if (!isWrappable(command, await ownFilters(folder).catch(() => [])))
    return { passed: !1, text: `Tests not run: only one plain test, build, lint or type-check command is accepted, not "${command}". For another folder use testFolder.` };
  let { code, raw, timedOut } = await runPlain(command, folder, TEST_LIMIT_MS), shown = (await shrinkOutput(command, raw, folder).catch(() => null) ?? raw).trim(), limit = code === 0 ? 600 : MAX_OUTPUT;
  shown.length > limit && (shown = `[start left out; full output in ${await saveRawOutput(raw)}]
${shown.slice(-limit)}`);
  let end = timedOut ? `stopped after ${TEST_LIMIT_MS / 6e4} minutes` : code === 0 ? "PASSED" : `FAILED (exit ${code})`;
  return { passed: code === 0, text: `Tests: ${end}
${shown}`.trim() };
}
var repoPath = z.string().describe("Absolute path to the repository root");
function registerCodeTools(server, compiler) {
  async function pick(repo, symbol, file) {
    let found = await compiler.findSymbols(repo, symbol, file);
    if (found.length === 1)
      return found[0];
    if (found.length === 0)
      return `Symbol not found: ${symbol}`;
    let ids = found.slice(0, 10).map((s) => s.id);
    return `"${symbol}" matches ${found.length} symbols; pass one of these ids:
${ids.join(`
`)}`;
  }
  server.tool("file_outline", "List a source file's symbols with line ranges, without their code. Use instead of reading the file to see its shape.", { repoPath, filePath: z.string() }, async ({ repoPath: repoPath2, filePath }) => {
    let outline = await compiler.outlineFile(repoPath2, filePath);
    if (!outline)
      return text(`Not an indexed source file: ${filePath}`, !0);
    let lines = outline.symbols.map((s) => {
      let indent = s.kind === "method" ? "  " : "";
      return `${s.startLine}-${s.endLine} ${indent}${declaration(s)}`;
    });
    return text(`${outline.filePath} (${outline.rawTokens} tokens in full)
${lines.join(`
`) || "no named symbols"}`);
  }), server.tool("find_symbol", "Find functions, classes, types and routes by part of their name. Returns file, lines and declaration.", { repoPath, query: z.string().min(2) }, async ({ repoPath: repoPath2, query }) => {
    let found = await compiler.searchSymbols(repoPath2, query);
    return text(found.map((s) => `${s.filePath}:${s.startLine}-${s.endLine} ${declaration(s)}`).join(`
`) || `No symbol with "${query}" in its name`);
  }), server.tool("rename_symbol", "Rename a top-level function, class, type or constant in every file that uses it (JS, TS, Python). Refuses when a same-named thing makes it unsafe. Lists places it left alone, such as comments and text.", { repoPath, symbol: z.string().describe("Symbol id or name"), newName: z.string(), filePath: z.string().optional() }, async ({ repoPath: repoPath2, symbol, newName, filePath }) => {
    let target = await pick(repoPath2, symbol, filePath);
    if (typeof target == "string")
      return text(target, !0);
    let r = await compiler.renameSymbol(repoPath2, target, newName);
    if (!r.ok)
      return text(r.error, !0);
    let places = r.changed.map((c) => `${c.filePath} (${c.places})`).join(", "), left = r.notChanged.slice(0, MAX_REFERENCES).join(", ");
    return text(`Renamed ${target.name} to ${newName} in ${places}.${left ? ` Left alone, check: ${left}` : ""}`);
  }), server.tool("find_references", "List the symbols that use a function, class, type or route, with the line where they do.", {
    repoPath,
    symbol: z.string().describe("Symbol id or name"),
    filePath: z.string().optional()
  }, async ({ repoPath: repoPath2, symbol, filePath }) => {
    let target = await pick(repoPath2, symbol, filePath);
    if (typeof target == "string")
      return text(target, !0);
    let refs = await compiler.findReferences(repoPath2, target), lines = refs.slice(0, MAX_REFERENCES).map((r) => `${r.from.filePath}:${r.line} ${r.from.qualifiedName}: ${r.text}`);
    refs.length > MAX_REFERENCES && lines.push(`(${refs.length - MAX_REFERENCES} more)`);
    let at = `${target.filePath}:${target.startLine}-${target.endLine}`;
    return text([
      `${target.qualifiedName} ${at}: ${refs.length} reference(s), matched by name and imports`,
      ...lines
    ].join(`
`));
  }), server.tool("change_code", "Make all changes of a step in one call, with the tests for them, then run the tests. Writes everything or nothing. Answers with the test result and only what failed.", {
    repoPath,
    edits: z.array(z.object({
      symbol: z.string().optional().describe("Id, name or Class.method to change as a whole"),
      filePath: z.string().optional().describe("With find, for a new file, or to tell symbols of one name apart"),
      find: z.string().optional().describe("Text to replace; must be in the file exactly once"),
      code: z.string().optional().describe("New code. Without symbol and find: the text of a new file"),
      position: z.enum(["replace", "before", "after", "delete"]).optional().describe("For symbol. Default: replace")
    })).min(1).max(40),
    test: z.string().optional().describe("One plain command for the tests that matter, such as npm test -- cart"),
    testFolder: z.string().optional().describe("Folder in the repository to run it in")
  }, async ({ repoPath: repoPath2, edits, test, testFolder }) => {
    let root = path.resolve(repoPath2), folder = path.resolve(root, testFolder ?? ".");
    if (path.relative(root, folder).startsWith("..") || path.isAbsolute(path.relative(root, folder)))
      return text("testFolder is outside the repository; nothing was written", !0);
    if (test && STARTS_CHECK.test(test))
      return text("A check of the app needs a yes on DevBuddy's page; use the check_app tools. Nothing was written.", !0);
    if (edits.some((e) => e.filePath && keptFile(path.resolve(root, e.filePath))))
      return text("This file belongs to DevBuddy's question to the person. Nothing was written.", !0);
    let result = await changeCode(compiler, root, edits);
    if (!result.ok)
      return text(result.error, !0);
    let written = `Written: ${result.written.join("; ")}`;
    if (!test)
      return text(written);
    let run = await runTests(test, folder);
    return text(`${written}
${run.text}`, !run.passed);
  }), server.tool("edit_symbol", "Replace a whole function, method or class, insert code before/after it, or delete it, without quoting the old code. Refuses if the file would stop parsing, or to delete what is still used.", {
    repoPath,
    symbol: z.string().describe("Symbol id or name"),
    code: z.string().min(1).optional().describe("New code, indented as in the file; the comment above the symbol is kept. Not for delete"),
    position: z.enum(["replace", "before", "after", "delete"]).optional().describe("Default: replace"),
    filePath: z.string().optional()
  }, async ({ repoPath: repoPath2, symbol, code, position, filePath }) => {
    let target = await pick(repoPath2, symbol, filePath);
    if (typeof target == "string")
      return text(target, !0);
    if (position === "delete") {
      let deleted = await compiler.deleteSymbol(repoPath2, target);
      return deleted.ok ? text(`Deleted ${target.qualifiedName} from ${target.filePath}`) : text(deleted.error, !0);
    }
    if (!code)
      return text("code is needed", !0);
    let result = await compiler.editSymbol(repoPath2, target, code, position);
    return result.ok ? text(`Written: ${target.filePath}:${result.startLine}-${result.endLine}`) : text(result.error, !0);
  }), server.tool("route_step", "Get the model size, effort and subagent for one step of the task. Call it again with `failures` after a failed attempt to move up.", {
    repoPath,
    task: z.string().describe("What this step does"),
    step: z.enum(["read", "diagnose", "plan", "write", "check"]).optional(),
    failures: z.number().int().min(0).max(10).optional()
  }, async ({ repoPath: repoPath2, task, step, failures }) => {
    let packet = await compiler.compile(repoPath2, { task, tokenBudget: 2e3 }), complexity = packet.items.length > 0 ? packet.metrics.complexityScore : 0, codeTokens = packet.rawBaselineTokens, route = routeStep({ task, step, failures, complexity, codeTokens });
    return text(JSON.stringify({ ...route, agent: route.agent && agentName(route.agent) }));
  });
}
export {
  registerCodeTools
};
