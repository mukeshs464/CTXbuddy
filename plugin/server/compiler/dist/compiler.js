// packages/compiler/dist/compiler.js
import fs from "node:fs/promises";
import path from "node:path";
import { mineGitCoChanges, readPastCommits } from "./gitGraph.js";
import { CodeGraph } from "./graph.js";
import { loadCtxIgnore } from "./ignore.js";
import { packContext } from "./packer.js";
import { rankSymbols } from "./rank.js";
import { applyEdits } from "./rename.js";
import { guardsOf } from "./guards.js";
import { listPages } from "./pages.js";
import { detectLanguage } from "./languages.js";
import { AstParser } from "./parser.js";
var IGNORE_DIRS = /* @__PURE__ */ new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".turbo",
  ".cache",
  ".ctx-compile",
  ".gradle",
  ".build",
  "DerivedData",
  "Pods"
]), VENDORED = ["modules.txt", "autoload.php"];
function samePage(declared, asked) {
  let parts = declared.split("/"), given = asked.split("?")[0].split("/");
  return parts.length === given.length && parts.every((p, i) => p === given[i] || given[i] !== "" && /^(?::|\{|<)/.test(p));
}
var GIT_COCHANGE_TTL_MS = 3e4, DISK_CACHE_DIR = ".ctx-compile", DISK_CACHE_VERSION = 6, ContextCompiler = class {
  options;
  constructor(options = {}) {
    this.options = options;
  }
  parser = new AstParser();
  graph = new CodeGraph();
  indexedRoot = null;
  fileMtimes = /* @__PURE__ */ new Map();
  parsedFileCache = /* @__PURE__ */ new Map();
  ctxIgnoreMtimeMs = null;
  gitCoChangesCache = null;
  lastIncrementalStats = {
    parsedFiles: 0,
    cachedFiles: 0,
    removedFiles: 0,
    durationMs: 0
  };
  async indexRepo(repoRoot, force = !1) {
    let start = performance.now(), absRoot = path.resolve(repoRoot), ignoreMatcher = await loadCtxIgnore(absRoot), files = await collectSourceFiles(absRoot, ignoreMatcher);
    if (!force && this.indexedRoot === absRoot && this.ctxIgnoreMtimeMs === ignoreMatcher.mtimeMs && this.isCacheFresh(absRoot, files)) {
      this.lastIncrementalStats = {
        parsedFiles: 0,
        cachedFiles: files.length,
        removedFiles: 0,
        durationMs: Math.round(performance.now() - start)
      };
      return;
    }
    let sameRoot = !force && this.indexedRoot === absRoot, useDisk = !!this.options.diskCache, prevCache = sameRoot ? this.parsedFileCache : useDisk && !force ? await readDiskCache(absRoot) : /* @__PURE__ */ new Map(), nextGraph = new CodeGraph(), nextMtimes = /* @__PURE__ */ new Map(), nextCache = /* @__PURE__ */ new Map(), parsedFiles = 0, cachedFiles = 0;
    for (let file of files) {
      let lang = detectLanguage(file.absPath);
      if (!lang)
        continue;
      let prev = prevCache.get(file.relPath), parsed;
      if (prev && prev.mtimeMs === file.mtimeMs && prev.size === file.size)
        parsed = prev.parsed, cachedFiles++;
      else {
        let source = await fs.readFile(file.absPath, "utf-8");
        parsed = await this.parser.parseFile(file.relPath, source, lang), parsedFiles++;
      }
      let cachedParse = useDisk ? { ...parsed, symbols: parsed.symbols.map((s) => ({ ...s })) } : parsed;
      nextGraph.addFile({
        filePath: file.relPath,
        language: parsed.language,
        mtimeMs: file.mtimeMs,
        rawTokens: parsed.rawTokens,
        imports: parsed.imports,
        importBindings: parsed.importBindings,
        routerMounts: parsed.routerMounts,
        symbolIds: parsed.symbols.map((s) => s.id)
      }, parsed.symbols), nextMtimes.set(file.relPath, file.mtimeMs), nextCache.set(file.relPath, {
        mtimeMs: file.mtimeMs,
        size: file.size,
        parsed: cachedParse
      });
    }
    useDisk && parsedFiles > 0 && await writeDiskCache(absRoot, nextCache);
    let removedFiles = 0;
    if (sameRoot)
      for (let relPath of prevCache.keys())
        nextCache.has(relPath) || removedFiles++;
    let coChanges, now = Date.now();
    if (!force && this.gitCoChangesCache && this.gitCoChangesCache.repoRoot === absRoot && now - this.gitCoChangesCache.fetchedAt < GIT_COCHANGE_TTL_MS)
      coChanges = this.gitCoChangesCache.pairs;
    else {
      let commits = readPastCommits(absRoot);
      coChanges = await mineGitCoChanges(absRoot), this.gitCoChangesCache = {
        repoRoot: absRoot,
        pairs: coChanges,
        commits: await commits,
        fetchedAt: now
      };
    }
    nextGraph.buildEdges(coChanges), this.graph = nextGraph, this.indexedRoot = absRoot, this.fileMtimes = nextMtimes, this.parsedFileCache = nextCache, this.ctxIgnoreMtimeMs = ignoreMatcher.mtimeMs, this.lastIncrementalStats = {
      parsedFiles,
      cachedFiles,
      removedFiles,
      durationMs: Math.round(performance.now() - start)
    };
  }
  isCacheFresh(_absRoot, files) {
    if (files.length !== this.parsedFileCache.size)
      return !1;
    for (let f of files) {
      let cached = this.parsedFileCache.get(f.relPath);
      if (!cached || cached.mtimeMs !== f.mtimeMs || cached.size !== f.size)
        return !1;
    }
    return !0;
  }
  async compile(repoRoot, request) {
    let start = performance.now();
    await this.indexRepo(repoRoot);
    let ranking = rankSymbols(this.graph, request.task, this.gitCoChangesCache?.commits, request.hints), compileTimeMs = Math.round(performance.now() - start);
    return packContext(this.graph, {
      task: request.task,
      tokenBudget: request.tokenBudget,
      shortlist: request.shortlist,
      ranking,
      compileTimeMs,
      minRelevanceScore: request.minRelevanceScore,
      maxSymbols: request.maxSymbols,
      maxPerFile: request.maxPerFile,
      focusFiles: request.focusFiles,
      focusSymbols: request.focusSymbols,
      excludeSymbols: request.excludeSymbols
    });
  }
  async expandSymbol(repoRoot, symbolIdOrName) {
    await this.indexRepo(repoRoot);
    let direct = this.graph.nodes.get(symbolIdOrName);
    if (direct)
      return direct;
    for (let sym of this.graph.nodes.values())
      if (sym.qualifiedName === symbolIdOrName || sym.name === symbolIdOrName)
        return sym;
    return null;
  }
  /** All symbols whose id, qualified name or name equals `query`, optionally in one file. */
  async findSymbols(repoRoot, query, filePath) {
    await this.indexRepo(repoRoot);
    let direct = this.graph.nodes.get(query);
    if (direct)
      return [direct];
    let file = filePath?.replace(/\\/g, "/"), inFile = Array.from(this.graph.nodes.values()).filter((s) => !file || s.filePath === file || s.filePath.endsWith(`/${file}`)), qualified = inFile.filter((s) => s.qualifiedName === query);
    return qualified.length > 0 ? qualified : inFile.filter((s) => s.name === query);
  }
  /** Symbols whose name contains `query` (any case), best match first. */
  async searchSymbols(repoRoot, query, limit = 20) {
    await this.indexRepo(repoRoot);
    let q = query.toLowerCase(), rank = (s) => {
      let name = s.name.toLowerCase();
      return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3;
    };
    return Array.from(this.graph.nodes.values()).filter((s) => s.qualifiedName.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length || a.id.localeCompare(b.id)).slice(0, limit);
  }
  /** Symbols of one file in source order, or null when the file is not indexed. */
  async outlineFile(repoRoot, filePath) {
    await this.indexRepo(repoRoot);
    let wanted = path.isAbsolute(filePath) ? path.relative(path.resolve(repoRoot), filePath).replace(/\\/g, "/") : filePath.replace(/\\/g, "/").replace(/^\.\//, ""), info = this.graph.files.get(wanted) ?? Array.from(this.graph.files.values()).find((f) => f.filePath.endsWith(`/${wanted}`));
    if (!info)
      return null;
    let symbols = info.symbolIds.map((id) => this.graph.nodes.get(id)).filter((s) => !!s).sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
    return { filePath: info.filePath, rawTokens: info.rawTokens, symbols };
  }
  /** HTTP pages declared in the repo. */
  async listPages(repoRoot) {
    return await this.indexRepo(repoRoot), listPages(this.graph.nodes.values());
  }
  /** The pages, each with its code and the names of the checks in front of it (`requireLogin`, `Depends(...)`). */
  async listGuardedPages(repoRoot) {
    let pages = await this.listPages(repoRoot), withPages = new Set(pages.map((p) => p.filePath)), files = /* @__PURE__ */ new Map();
    for (let file of this.fileMtimes.keys()) {
      let language = detectLanguage(file);
      if (!language)
        continue;
      let source = await fs.readFile(path.join(path.resolve(repoRoot), file), "utf-8").catch(() => "");
      (withPages.has(file) || /\.use\(/.test(source)) && files.set(file, await this.parser.guards(source, language));
    }
    return pages.map((p) => ({ ...p, guards: guardsOf(p, files), code: this.graph.nodes.get(p.symbolId)?.body ?? "" }));
  }
  /**
   * Calls that wait for something inside a loop, in the page's handler or in code it calls
   * (two calls deep). Read from the source, so it says what looks repeated, not what was slow.
   */
  async findLoopedCalls(repoRoot, method, pagePath) {
    let page = (await this.listPages(repoRoot)).find((p) => p.method === method.toUpperCase() && samePage(p.path, pagePath)), start = page && this.graph.nodes.get(page.symbolId);
    if (!start)
      return [];
    let reached = /* @__PURE__ */ new Map([[start.id, start]]), frontier = [start];
    for (let depth = 0; depth < 2; depth++)
      frontier = frontier.flatMap((s) => (this.graph.outgoing.get(s.id) ?? []).flatMap((e) => {
        let to = this.graph.nodes.get(e.to);
        return !to || e.kind !== "calls" || reached.has(to.id) ? [] : (reached.set(to.id, to), [to]);
      }));
    let out = [], byFile = /* @__PURE__ */ new Map();
    for (let s of reached.values())
      byFile.set(s.filePath, [...byFile.get(s.filePath) ?? [], s]);
    for (let [filePath, symbols] of byFile) {
      let source = await fs.readFile(path.join(path.resolve(repoRoot), filePath), "utf-8");
      for (let call of await this.parser.loopedCalls(source, symbols[0].language))
        symbols.some((s) => call.line >= s.startLine && call.line <= s.endLine) && out.push({ ...call, filePath });
    }
    return out;
  }
  /** Symbols that use `symbol`, each with the first line where it does. */
  async findReferences(repoRoot, symbol) {
    await this.indexRepo(repoRoot);
    let seen = /* @__PURE__ */ new Set(), refs = [];
    for (let edge of this.graph.incoming.get(symbol.id) ?? []) {
      let from = this.graph.nodes.get(edge.from);
      if (!from || edge.kind === "git_cochange" || seen.has(from.id))
        continue;
      seen.add(from.id);
      let word = new RegExp(`(?<![\\w$])${escapeRegExp(symbol.name)}(?![\\w$])`), lines = from.body.split(/\r?\n/), docLines = from.docComment ? from.docComment.split(/\r?\n/).length : 0, at = lines.findIndex((l, i) => i >= docLines && word.test(l));
      refs.push({
        from,
        line: at < 0 ? from.startLine : Math.max(from.startLine, from.startLine + at - docLines),
        text: at < 0 ? edge.kind : lines[at].trim().slice(0, 140)
      });
    }
    return refs.filter((r) => r.from.kind !== "class" || !refs.some((o) => o !== r && o.from.filePath === r.from.filePath && o.from.startLine >= r.from.startLine && o.from.endLine <= r.from.endLine));
  }
  hasSyntaxError(source, language) {
    return this.parser.hasSyntaxError(source, language);
  }
  /**
   * Replaces one symbol's source, or inserts code before/after it, without the caller
   * quoting the old code. Refuses when the file would no longer parse.
   */
  async editSymbol(repoRoot, symbol, code, position = "replace") {
    let absPath = path.join(path.resolve(repoRoot), symbol.filePath), source = await fs.readFile(absPath, "utf-8"), node = symbol.docComment ? symbol.body.slice(symbol.docComment.length + 1) : symbol.body, lineStart = 0;
    for (let l = 1; l < symbol.startLine; l++)
      lineStart = source.indexOf(`
`, lineStart) + 1;
    let start = source.indexOf(node, lineStart), lineEnd = source.indexOf(`
`, lineStart);
    if (start < 0 || lineEnd >= 0 && start > lineEnd)
      return { ok: !1, error: `${symbol.filePath} changed since it was indexed; try again` };
    let eol = source.includes(`\r
`) ? `\r
` : `
`, insert = code.replace(/\r?\n/g, eol).replace(/\s+$/, ""), indent = /^[ \t]*/.exec(source.slice(lineStart))?.[0] ?? "", next, firstLine = symbol.startLine;
    if (position === "replace") {
      let before = source.slice(lineStart, start).trim();
      insert = insert.trimStart(), before && insert.startsWith(`${before} `) && (insert = insert.slice(before.length + 1)), next = source.slice(0, start) + insert + source.slice(start + node.length);
    } else if (position === "before") {
      let docLines = symbol.docComment ? symbol.docComment.split(/\r?\n/).length : 0, at = lineStart;
      for (let i = 0; i < docLines; i++)
        at = source.lastIndexOf(`
`, at - 2) + 1;
      firstLine -= docLines, next = `${source.slice(0, at)}${indentFirst(insert, indent)}${eol}${eol}${source.slice(at)}`;
    } else {
      let nl = source.indexOf(`
`, start + node.length), at = nl < 0 ? source.length : nl + 1, lead = nl < 0 ? eol + eol : eol;
      firstLine = symbol.endLine + 2, next = `${source.slice(0, at)}${lead}${indentFirst(insert, indent)}${eol}${source.slice(at)}`;
    }
    return await this.parser.hasSyntaxError(next, symbol.language) && !await this.parser.hasSyntaxError(source, symbol.language) ? { ok: !1, error: `${symbol.filePath} would no longer parse; nothing was written` } : (await fs.writeFile(absPath, next, "utf-8"), {
      ok: !0,
      startLine: firstLine,
      endLine: firstLine + insert.split(`
`).length - 1
    });
  }
  /**
   * Removes one symbol with the comment above it. Refuses while other code still names it,
   * and when the file would no longer parse.
   */
  async deleteSymbol(repoRoot, symbol) {
    let no = (error) => ({ ok: !1, error: `${error}; nothing was deleted` });
    if (/[ /]/.test(symbol.name) && symbol.kind === "variable")
      return no(`${symbol.filePath}:${symbol.startLine} is setup code without a name of its own`);
    let root = path.resolve(repoRoot), uses = new Set((await this.findReferences(repoRoot, symbol)).map((r) => `${r.from.filePath}:${r.line}`));
    if (symbol.kind !== "method") {
      let word = new RegExp(`(?<![\\w$])${escapeRegExp(symbol.name)}(?![\\w$])`), reach = /^(?:typescript|tsx|javascript|python)$/.test(symbol.language) ? this.graph.filesReaching(symbol.filePath) : new Set(this.graph.files.keys()), twins = new Set(Array.from(this.graph.nodes.values()).filter((s) => s.name === symbol.name && s.id !== symbol.id).map((s) => s.filePath));
      for (let file2 of reach)
        twins.has(file2) && file2 !== symbol.filePath || (await fs.readFile(path.join(root, file2), "utf-8")).split(`
`).forEach((text, i) => {
          !(file2 === symbol.filePath && i + 1 >= symbol.startLine && i + 1 <= symbol.endLine) && word.test(text) && !/^\s*(?:\/\/|#|\*|\/\*)/.test(text) && uses.add(`${file2}:${i + 1}`);
        });
    }
    if (uses.size > 0) {
      let list = Array.from(uses);
      return no(`${symbol.qualifiedName} is still used in ${list.slice(0, 8).join(", ")}${list.length > 8 ? ` and ${list.length - 8} more` : ""}`);
    }
    let file = path.join(root, symbol.filePath), source = await fs.readFile(file, "utf-8"), lines = source.split(`
`), node = (symbol.docComment ? symbol.body.slice(symbol.docComment.length + 1) : symbol.body).split(`
`), first = lines[symbol.startLine - 1] ?? "", last = lines[symbol.endLine - 1] ?? "", before = first.slice(0, first.indexOf(node[0].trimEnd())), after = last.slice(last.lastIndexOf(node[node.length - 1].trimEnd()) + node[node.length - 1].trimEnd().length);
    if (!first.includes(node[0].trimEnd()) || !/^\s*(?:export\s+(?:default\s+)?)?$/.test(before) || !/^[;,\s]*$/.test(after))
      return no(`${symbol.qualifiedName} shares its lines with other code`);
    let from = symbol.startLine - 1 - (symbol.docComment ? symbol.docComment.split(`
`).length : 0);
    if (/^\s*@|^\s*\}?\)\s*$/.test(lines[from - 1] ?? ""))
      return no(`line ${from} above ${symbol.qualifiedName} may belong to it`);
    let to = symbol.endLine;
    !lines[to]?.trim() && !lines[from - 1]?.trim() && to++, to > lines.length && (from = Math.max(0, from - 1));
    let next = [...lines.slice(0, from), ...lines.slice(to)].join(`
`);
    return await this.parser.hasSyntaxError(next, symbol.language) && !await this.parser.hasSyntaxError(source, symbol.language) ? no(`${symbol.filePath} would no longer parse`) : (await fs.writeFile(file, next, "utf-8"), { ok: !0 });
  }
  /**
   * Renames a top-level function, class, type or constant in every file that can see it.
   * Writes all files or none.
   */
  async renameSymbol(repoRoot, symbol, newName) {
    let no = (error) => ({ ok: !1, error: `${error}; nothing was written` }), { name, language } = symbol;
    if (!/^(?:typescript|tsx|javascript|python)$/.test(language))
      return no(`renaming is not supported for ${language} yet`);
    if (symbol.kind === "method" || symbol.qualifiedName.includes(".") || /[ /]/.test(name))
      return no(`${symbol.qualifiedName} is not a top-level function, class, type or constant, so its users cannot be told apart by name`);
    if (!/^[A-Za-z_$][\w$]*$/.test(newName) || newName === name)
      return no(`"${newName}" is not a new valid name`);
    await this.indexRepo(repoRoot);
    let twins = Array.from(this.graph.nodes.values()).filter((s) => s.name === name && s.id !== symbol.id), root = path.resolve(repoRoot), reach = this.graph.filesReaching(symbol.filePath), twin = twins.find((s) => reach.has(s.filePath));
    if (twin)
      return no(`${twin.filePath}:${twin.startLine} also defines "${name}"`);
    let writes = [], changed = [], notChanged = [];
    for (let [filePath, info] of this.graph.files) {
      let file = path.join(root, filePath), source = await fs.readFile(file, "utf-8");
      if (!source.includes(name))
        continue;
      let mentions = () => source.split(`
`).flatMap((l, i) => new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`).test(l) ? [i + 1] : []);
      if (!reach.has(filePath)) {
        let from = this.graph.unresolvedImport(filePath, source, name), stem = path.posix.basename(symbol.filePath).replace(/\.\w+$/, ""), folder = path.posix.basename(path.posix.dirname(symbol.filePath));
        if (from && from.split(/[/.]/).some((part) => part === stem || part === folder))
          return no(`${filePath} imports "${name}" from "${from}", which could not be followed to a file`);
        notChanged.push(...mentions().map((l) => `${filePath}:${l}`));
        continue;
      }
      let plan = await this.parser.planRename(source, info.language, name, newName, {
        definitionLine: filePath === symbol.filePath ? symbol.startLine : null,
        modules: new Set(Object.keys(info.importBindings ?? {}))
      });
      if (plan.conflict)
        return no(`${filePath} ${plan.conflict}`);
      let after = applyEdits(source, plan.edits);
      if (plan.edits.length > 0) {
        if (await this.parser.hasSyntaxError(after, info.language) && !await this.parser.hasSyntaxError(source, info.language))
          return no(`${filePath} would no longer parse`);
        writes.push({ file, before: source, after }), changed.push({ filePath, places: plan.edits.length });
      }
      let lineOf = (at) => source.slice(0, at).split(`
`).length, done = new Set(plan.edits.map((e) => lineOf(e.start)));
      notChanged.push(...mentions().filter((l) => !done.has(l)).map((l) => `${filePath}:${l}`));
    }
    let written = [];
    try {
      for (let w of writes)
        written.push(w), await fs.writeFile(w.file, w.after, "utf-8");
    } catch (err) {
      for (let w of written)
        await fs.writeFile(w.file, w.before, "utf-8").catch(() => {
        });
      return no(err.message);
    }
    return { ok: !0, changed, notChanged };
  }
  async getGraphSnapshot(repoRoot) {
    return await this.indexRepo(repoRoot), {
      nodes: Array.from(this.graph.nodes.values()).map((n) => ({
        id: n.id,
        name: n.qualifiedName,
        kind: n.kind,
        filePath: n.filePath,
        startLine: n.startLine,
        endLine: n.endLine,
        tokensFull: n.tokensFull,
        tokensSig: n.tokensSig
      })),
      edges: this.graph.edges
    };
  }
};
async function hasDiskIndex(repoRoot) {
  let file = path.join(path.resolve(repoRoot), DISK_CACHE_DIR, "index.json");
  return fs.access(file).then(() => !0, () => !1);
}
async function readDiskCache(root) {
  try {
    let raw = await fs.readFile(path.join(root, DISK_CACHE_DIR, "index.json"), "utf-8"), data = JSON.parse(raw);
    return new Map(data.version === DISK_CACHE_VERSION ? data.files : []);
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
async function writeDiskCache(root, files) {
  let dir = path.join(root, DISK_CACHE_DIR), tmp = path.join(dir, `index.${process.pid}.tmp`);
  try {
    await fs.mkdir(dir, { recursive: !0 }), await fs.writeFile(path.join(dir, ".gitignore"), `*
`, "utf-8"), await fs.writeFile(tmp, JSON.stringify({ version: DISK_CACHE_VERSION, files: Array.from(files) }), "utf-8"), await fs.rename(tmp, path.join(dir, "index.json"));
  } catch {
    await fs.rm(tmp, { force: !0 }).catch(() => {
    });
  }
}
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function indentFirst(code, indent) {
  return /^\s/.test(code) ? code : indent + code;
}
async function collectSourceFiles(rootDir, ignoreMatcher) {
  async function walk(current) {
    let entries = await fs.readdir(current, { withFileTypes: !0 });
    return path.basename(current) === "vendor" && entries.some((e) => VENDORED.includes(e.name)) ? [] : (await Promise.all(entries.map(async (entry) => {
      if (IGNORE_DIRS.has(entry.name))
        return [];
      let fullPath = path.join(current, entry.name), relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      if (entry.isDirectory())
        return ignoreMatcher.isIgnored(relPath, !0) ? [] : walk(fullPath);
      if (!entry.isFile() || !detectLanguage(entry.name) || ignoreMatcher.isIgnored(relPath, !1))
        return [];
      let stat = await fs.stat(fullPath);
      return [{ absPath: fullPath, relPath, mtimeMs: stat.mtimeMs, size: stat.size }];
    }))).flat();
  }
  return walk(rootDir);
}
export {
  ContextCompiler,
  IGNORE_DIRS,
  hasDiskIndex
};
