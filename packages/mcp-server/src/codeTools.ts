import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import path from "node:path";
import { keptFile } from "./askPerson.js";
import { STARTS_CHECK } from "./hookLogic.js";
import { agentName } from "./rules.js";
import { changeCode, routeStep, type ContextCompiler, type SymbolNode } from "@ctx-compile/compiler";
import { z } from "zod";

const MAX_REFERENCES = 30;

function text(body: string, isError = false) {
  return { content: [{ type: "text" as const, text: body }], ...(isError ? { isError } : {}) };
}

/** One line for a symbol: its declaration without comment, body or line breaks. */
function declaration(s: SymbolNode): string {
  const own = s.docComment ? s.signature.slice(s.docComment.length + 1) : s.signature;
  const flat = own
    .replace(/\s*\{ \/\* \.\.\. \*\/ \}$/, "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > 160 ? `${flat.slice(0, 157)}...` : flat;
}

/** Below the time after which programs give up on a tool that does not answer. */
const TEST_LIMIT_MS = 9 * 60_000;
/** More of a failure than this is rarely read; the whole output is in the file that is named. */
const MAX_OUTPUT = 6000;

/** Runs a plain test command. The first line says how it ended; of a run that passed, little else is sent. */
async function runTests(command: string, folder: string): Promise<{ passed: boolean; text: string }> {
  const [{ isWrappable, runPlain }, { ownFilters }, { shrinkOutput }, { saveRawOutput }] = await Promise.all([
    import("./runCommand.js"), import("./filters.js"), import("./shrink.js"), import("./store.js"),
  ]);
  if (!isWrappable(command, await ownFilters(folder).catch(() => []))) {
    return { passed: false, text: `Tests not run: only one plain test, build, lint or type-check command is accepted, not "${command}". For another folder use testFolder.` };
  }
  const { code, raw, timedOut } = await runPlain(command, folder, TEST_LIMIT_MS);
  let shown = ((await shrinkOutput(command, raw, folder).catch(() => null)) ?? raw).trim();
  const limit = code === 0 ? 600 : MAX_OUTPUT;
  if (shown.length > limit) shown = `[start left out; full output in ${await saveRawOutput(raw)}]\n${shown.slice(-limit)}`;
  const end = timedOut ? `stopped after ${TEST_LIMIT_MS / 60_000} minutes` : code === 0 ? "PASSED" : `FAILED (exit ${code})`;
  return { passed: code === 0, text: `Tests: ${end}\n${shown}`.trim() };
}

const repoPath = z.string().describe("Absolute path to the repository root");

export function registerCodeTools(server: McpServer, compiler: ContextCompiler): void {
  /** The one symbol meant by the caller, or a message that says why there is none. */
  async function pick(repo: string, symbol: string, file?: string): Promise<SymbolNode | string> {
    const found = await compiler.findSymbols(repo, symbol, file);
    if (found.length === 1) return found[0];
    if (found.length === 0) return `Symbol not found: ${symbol}`;
    const ids = found.slice(0, 10).map((s) => s.id);
    return `"${symbol}" matches ${found.length} symbols; pass one of these ids:\n${ids.join("\n")}`;
  }

  server.tool(
    "file_outline",
    "List a source file's symbols with line ranges, without their code. Use instead of reading the file to see its shape.",
    { repoPath, filePath: z.string() },
    async ({ repoPath, filePath }) => {
      const outline = await compiler.outlineFile(repoPath, filePath);
      if (!outline) return text(`Not an indexed source file: ${filePath}`, true);
      const lines = outline.symbols.map((s) => {
        const indent = s.kind === "method" ? "  " : "";
        return `${s.startLine}-${s.endLine} ${indent}${declaration(s)}`;
      });
      return text(
        `${outline.filePath} (${outline.rawTokens} tokens in full)\n${lines.join("\n") || "no named symbols"}`
      );
    }
  );

  server.tool(
    "find_symbol",
    "Find functions, classes, types and routes by part of their name. Returns file, lines and declaration.",
    { repoPath, query: z.string().min(2) },
    async ({ repoPath, query }) => {
      const found = await compiler.searchSymbols(repoPath, query);
      return text(
        found.map((s) => `${s.filePath}:${s.startLine}-${s.endLine} ${declaration(s)}`).join("\n") ||
          `No symbol with "${query}" in its name`
      );
    }
  );

  server.tool(
    "rename_symbol",
    "Rename a top-level function, class, type or constant in every file that uses it (JS, TS, Python). Refuses when a same-named thing makes it unsafe. Lists places it left alone, such as comments and text.",
    { repoPath, symbol: z.string().describe("Symbol id or name"), newName: z.string(), filePath: z.string().optional() },
    async ({ repoPath, symbol, newName, filePath }) => {
      const target = await pick(repoPath, symbol, filePath);
      if (typeof target === "string") return text(target, true);
      const r = await compiler.renameSymbol(repoPath, target, newName);
      if (!r.ok) return text(r.error, true);
      const places = r.changed.map((c) => `${c.filePath} (${c.places})`).join(", ");
      const left = r.notChanged.slice(0, MAX_REFERENCES).join(", ");
      return text(`Renamed ${target.name} to ${newName} in ${places}.${left ? ` Left alone, check: ${left}` : ""}`);
    }
  );

  server.tool(
    "find_references",
    "List the symbols that use a function, class, type or route, with the line where they do.",
    {
      repoPath,
      symbol: z.string().describe("Symbol id or name"),
      filePath: z.string().optional(),
    },
    async ({ repoPath, symbol, filePath }) => {
      const target = await pick(repoPath, symbol, filePath);
      if (typeof target === "string") return text(target, true);
      const refs = await compiler.findReferences(repoPath, target);
      const lines = refs
        .slice(0, MAX_REFERENCES)
        .map((r) => `${r.from.filePath}:${r.line} ${r.from.qualifiedName}: ${r.text}`);
      if (refs.length > MAX_REFERENCES) lines.push(`(${refs.length - MAX_REFERENCES} more)`);
      const at = `${target.filePath}:${target.startLine}-${target.endLine}`;
      return text(
        [
          `${target.qualifiedName} ${at}: ${refs.length} reference(s), matched by name and imports`,
          ...lines,
        ].join("\n")
      );
    }
  );

  server.tool(
    "change_code",
    "Make all changes of a step in one call, with the tests for them, then run the tests. Writes everything or nothing. Answers with the test result and only what failed.",
    {
      repoPath,
      edits: z
        .array(
          z.object({
            symbol: z.string().optional().describe("Id, name or Class.method to change as a whole"),
            filePath: z.string().optional().describe("With find, for a new file, or to tell symbols of one name apart"),
            find: z.string().optional().describe("Text to replace; must be in the file exactly once"),
            code: z.string().optional().describe("New code. Without symbol and find: the text of a new file"),
            position: z.enum(["replace", "before", "after", "delete"]).optional().describe("For symbol. Default: replace"),
          })
        )
        .min(1)
        .max(40),
      test: z.string().optional().describe("One plain command for the tests that matter, such as npm test -- cart"),
      testFolder: z.string().optional().describe("Folder in the repository to run it in"),
    },
    async ({ repoPath, edits, test, testFolder }) => {
      const root = path.resolve(repoPath);
      const folder = path.resolve(root, testFolder ?? ".");
      if (path.relative(root, folder).startsWith("..") || path.isAbsolute(path.relative(root, folder))) return text("testFolder is outside the repository; nothing was written", true);
      // The same two things that the hook keeps from Claude's own tools.
      if (test && STARTS_CHECK.test(test)) return text("A check of the app needs a yes on DevBuddy's page; use the check_app tools. Nothing was written.", true);
      if (edits.some((e) => e.filePath && keptFile(path.resolve(root, e.filePath)))) return text("This file belongs to DevBuddy's question to the person. Nothing was written.", true);
      const result = await changeCode(compiler, root, edits);
      if (!result.ok) return text(result.error, true);
      const written = `Written: ${result.written.join("; ")}`;
      if (!test) return text(written);
      const run = await runTests(test, folder);
      return text(`${written}\n${run.text}`, !run.passed);
    }
  );

  server.tool(
    "edit_symbol",
    "Replace a whole function, method or class, insert code before/after it, or delete it, without quoting the old code. Refuses if the file would stop parsing, or to delete what is still used.",
    {
      repoPath,
      symbol: z.string().describe("Symbol id or name"),
      code: z
        .string()
        .min(1)
        .optional()
        .describe("New code, indented as in the file; the comment above the symbol is kept. Not for delete"),
      position: z
        .enum(["replace", "before", "after", "delete"])
        .optional()
        .describe("Default: replace"),
      filePath: z.string().optional(),
    },
    async ({ repoPath, symbol, code, position, filePath }) => {
      const target = await pick(repoPath, symbol, filePath);
      if (typeof target === "string") return text(target, true);
      if (position === "delete") {
        const deleted = await compiler.deleteSymbol(repoPath, target);
        return deleted.ok ? text(`Deleted ${target.qualifiedName} from ${target.filePath}`) : text(deleted.error, true);
      }
      if (!code) return text("code is needed", true);
      const result = await compiler.editSymbol(repoPath, target, code, position);
      return result.ok
        ? text(`Written: ${target.filePath}:${result.startLine}-${result.endLine}`)
        : text(result.error, true);
    }
  );

  server.tool(
    "route_step",
    "Get the model size, effort and subagent for one step of the task. Call it again with `failures` after a failed attempt to move up.",
    {
      repoPath,
      task: z.string().describe("What this step does"),
      step: z.enum(["read", "diagnose", "plan", "write", "check"]).optional(),
      failures: z.number().int().min(0).max(10).optional(),
    },
    async ({ repoPath, task, step, failures }) => {
      const packet = await compiler.compile(repoPath, { task, tokenBudget: 2000 });
      const complexity = packet.items.length > 0 ? packet.metrics.complexityScore : 0;
      const codeTokens = packet.rawBaselineTokens;
      const route = routeStep({ task, step, failures, complexity, codeTokens });
      return text(JSON.stringify({ ...route, agent: route.agent && agentName(route.agent) }));
    }
  );
}
