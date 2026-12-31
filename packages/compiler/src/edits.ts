import fs from "node:fs/promises";
import path from "node:path";
import type { ContextCompiler } from "./compiler.js";
import { detectLanguage } from "./languages.js";
import type { SymbolNode } from "./types.js";

/** One change: to a symbol, to a piece of text that is there once, or a new file. */
export interface CodeEdit {
  /** Id, name, or `Class.method`. */
  symbol?: string;
  filePath?: string;
  /** Text to replace, exactly as in the file and there only once. */
  find?: string;
  /** The new code. Without `symbol` and `find` it is the text of a new file. */
  code?: string;
  /** For a symbol. Default: replace. */
  position?: "replace" | "before" | "after" | "delete";
}

export type EditsResult = { ok: true; written: string[] } | { ok: false; error: string };

/** The file's full path, or null when it is outside the project or in Git's own folder. */
async function inside(root: string, filePath: string): Promise<string | null> {
  const full = path.resolve(root, filePath);
  const within = (dir: string, file: string) => {
    const rel = path.relative(dir, file);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel) && !rel.split(path.sep).some((p) => p.toLowerCase() === ".git");
  };
  if (!within(root, full)) return null;
  // A link inside the project may lead out of it.
  const realRoot = await fs.realpath(root);
  for (let at = full; ; at = path.dirname(at)) {
    const real = await fs.realpath(at).catch(() => null);
    if (real) return real === realRoot || within(realRoot, real) ? full : null;
    if (at === path.dirname(at)) return null;
  }
}

/** The text of a file, or null when there is none. Any other trouble is an error: undo would delete the file. */
const textOf = (file: string): Promise<string | null> =>
  fs.readFile(file, "utf-8").catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });

const count = (text: string, piece: string): number => text.split(piece).length - 1;

/** Makes all changes or none, in the order given. A later change sees what the earlier ones did. */
export async function changeCode(compiler: ContextCompiler, repoRoot: string, edits: readonly CodeEdit[]): Promise<EditsResult> {
  const root = path.resolve(repoRoot);
  /** What each file held before; null for one that was not there. */
  const before = new Map<string, string | null>();
  const written: string[] = [];
  const undo = async (error: string): Promise<EditsResult> => {
    for (const [file, text] of before) await (text === null ? fs.rm(file, { force: true }) : fs.writeFile(file, text, "utf-8"));
    return { ok: false, error: `${error.replace(/; nothing was (?:written|deleted)$/, "")}; nothing was written` };
  };
  const keep = async (file: string) => {
    if (!before.has(file)) before.set(file, await textOf(file));
  };

  const one = async (e: CodeEdit): Promise<string | null> => {
    if (e.symbol) {
      const found: SymbolNode[] = await compiler.findSymbols(root, e.symbol, e.filePath);
      if (found.length === 0) return `symbol not found: ${e.symbol}`;
      if (found.length > 1) return `"${e.symbol}" matches ${found.length} symbols; use one of these ids: ${found.slice(0, 6).map((s) => s.id).join(", ")}`;
      const [target] = found;
      await keep(path.join(root, target.filePath));
      if (e.position === "delete") {
        const r = await compiler.deleteSymbol(root, target);
        if (r.ok) written.push(`${target.filePath} (deleted ${target.qualifiedName})`);
        return r.ok ? null : r.error;
      }
      if (!e.code) return "code is needed";
      const r = await compiler.editSymbol(root, target, e.code, e.position);
      if (r.ok) written.push(`${target.filePath}:${r.startLine}-${r.endLine}`);
      return r.ok ? null : r.error;
    }
    if (!e.filePath) return "symbol or filePath is needed";
    if (e.code === undefined) return "code is needed";
    const file = await inside(root, e.filePath);
    if (!file) return `${e.filePath} is outside the project`;
    await keep(file);
    const now = await textOf(file);
    if (e.find === undefined) {
      if (now !== null) return `${e.filePath} exists; give find or symbol to change it`;
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, e.code, "utf-8");
      written.push(`${e.filePath} (new)`);
      return null;
    }
    if (now === null) return `file not found: ${e.filePath}`;
    const eol = now.includes("\r\n") ? "\r\n" : "\n";
    const [find, code] = [e.find, e.code].map((t) => t.replace(/\r?\n/g, eol));
    const times = find ? count(now, find) : 0;
    if (times !== 1) return `the text to find is ${times === 0 ? "not" : `${times} times`} in ${e.filePath}`;
    const at = now.indexOf(find);
    await fs.writeFile(file, now.slice(0, at) + code + now.slice(at + find.length), "utf-8");
    const line = now.slice(0, at).split("\n").length;
    written.push(`${e.filePath}:${line}-${line + code.split("\n").length - 1}`);
    return null;
  };

  try {
    for (const [i, e] of edits.entries()) {
      const error = await one(e);
      if (error) return await undo(edits.length > 1 ? `edit ${i + 1}: ${error}` : error);
    }
    for (const [file, old] of before) {
      const language = detectLanguage(file);
      const now = await textOf(file);
      if (!language || now === null || now === old) continue;
      if ((await compiler.hasSyntaxError(now, language)) && (old === null || !(await compiler.hasSyntaxError(old, language)))) {
        return await undo(`${path.relative(root, file).replace(/\\/g, "/")} would not parse`);
      }
    }
  } catch (err) {
    await undo("");
    throw err;
  }
  return { ok: true, written };
}
