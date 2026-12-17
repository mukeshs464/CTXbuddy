import fs from "node:fs/promises";
import path from "node:path";
import { mineGitCoChanges, type CoChangePair } from "./gitGraph.js";
import { CodeGraph } from "./graph.js";
import { loadCtxIgnore, type CtxIgnoreMatcher } from "./ignore.js";
import { packContext } from "./packer.js";
import { AstParser, detectLanguage, type ParsedFileResult } from "./parser.js";
import type {
  CompileRequest,
  CompileResult,
  GraphSnapshot,
  SymbolNode,
} from "./types.js";

export const IGNORE_DIRS = new Set([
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
]);

const GIT_COCHANGE_TTL_MS = 30_000;

export interface IncrementalIndexStats {
  parsedFiles: number;
  cachedFiles: number;
  removedFiles: number;
  durationMs: number;
}

interface CachedParsedFile {
  mtimeMs: number;
  size: number;
  parsed: ParsedFileResult;
}

interface CollectedFile {
  absPath: string;
  relPath: string;
  mtimeMs: number;
  size: number;
}

export class ContextCompiler {
  private readonly parser = new AstParser();
  private graph = new CodeGraph();
  private indexedRoot: string | null = null;
  private fileMtimes = new Map<string, number>();
  private parsedFileCache = new Map<string, CachedParsedFile>();
  private ctxIgnoreMtimeMs: number | null = null;
  private gitCoChangesCache: {
    repoRoot: string;
    pairs: CoChangePair[];
    fetchedAt: number;
  } | null = null;

  public lastIncrementalStats: IncrementalIndexStats = {
    parsedFiles: 0,
    cachedFiles: 0,
    removedFiles: 0,
    durationMs: 0,
  };

  async indexRepo(repoRoot: string, force = false): Promise<void> {
    const start = performance.now();
    const absRoot = path.resolve(repoRoot);
    const ignoreMatcher = await loadCtxIgnore(absRoot);
    const files = await collectSourceFiles(absRoot, ignoreMatcher);

    if (
      !force &&
      this.indexedRoot === absRoot &&
      this.ctxIgnoreMtimeMs === ignoreMatcher.mtimeMs &&
      this.isCacheFresh(absRoot, files)
    ) {
      this.lastIncrementalStats = {
        parsedFiles: 0,
        cachedFiles: files.length,
        removedFiles: 0,
        durationMs: Math.round(performance.now() - start),
      };
      return;
    }

    const sameRoot = !force && this.indexedRoot === absRoot;
    const prevCache = sameRoot
      ? this.parsedFileCache
      : new Map<string, CachedParsedFile>();

    const nextGraph = new CodeGraph();
    const nextMtimes = new Map<string, number>();
    const nextCache = new Map<string, CachedParsedFile>();

    let parsedFiles = 0;
    let cachedFiles = 0;

    for (const file of files) {
      const lang = detectLanguage(file.absPath);
      if (!lang) continue;

      const prev = prevCache.get(file.relPath);
      let parsed: ParsedFileResult;

      if (prev && prev.mtimeMs === file.mtimeMs && prev.size === file.size) {
        parsed = prev.parsed;
        cachedFiles++;
      } else {
        const source = await fs.readFile(file.absPath, "utf-8");
        parsed = await this.parser.parseFile(file.relPath, source, lang);
        parsedFiles++;
      }

      nextGraph.addFile(
        {
          filePath: file.relPath,
          language: parsed.language,
          mtimeMs: file.mtimeMs,
          rawTokens: parsed.rawTokens,
          imports: parsed.imports,
          importBindings: parsed.importBindings,
          routerMounts: parsed.routerMounts,
          symbolIds: parsed.symbols.map((s) => s.id),
        },
        parsed.symbols
      );
      nextMtimes.set(file.relPath, file.mtimeMs);
      nextCache.set(file.relPath, {
        mtimeMs: file.mtimeMs,
        size: file.size,
        parsed,
      });
    }

    let removedFiles = 0;
    if (sameRoot) {
      for (const relPath of prevCache.keys()) {
        if (!nextCache.has(relPath)) {
          removedFiles++;
        }
      }
    }

    let coChanges: CoChangePair[];
    const now = Date.now();
    if (
      !force &&
      this.gitCoChangesCache &&
      this.gitCoChangesCache.repoRoot === absRoot &&
      now - this.gitCoChangesCache.fetchedAt < GIT_COCHANGE_TTL_MS
    ) {
      coChanges = this.gitCoChangesCache.pairs;
    } else {
      coChanges = await mineGitCoChanges(absRoot);
      this.gitCoChangesCache = {
        repoRoot: absRoot,
        pairs: coChanges,
        fetchedAt: now,
      };
    }

    nextGraph.buildEdges(coChanges);

    this.graph = nextGraph;
    this.indexedRoot = absRoot;
    this.fileMtimes = nextMtimes;
    this.parsedFileCache = nextCache;
    this.ctxIgnoreMtimeMs = ignoreMatcher.mtimeMs;
    this.lastIncrementalStats = {
      parsedFiles,
      cachedFiles,
      removedFiles,
      durationMs: Math.round(performance.now() - start),
    };
  }

  private isCacheFresh(_absRoot: string, files: CollectedFile[]): boolean {
    if (files.length !== this.parsedFileCache.size) return false;
    for (const f of files) {
      const cached = this.parsedFileCache.get(f.relPath);
      if (!cached || cached.mtimeMs !== f.mtimeMs || cached.size !== f.size) {
        return false;
      }
    }
    return true;
  }

  async compile(
    repoRoot: string,
    request: CompileRequest
  ): Promise<CompileResult> {
    const start = performance.now();
    await this.indexRepo(repoRoot);

    const tokenBudget = request.tokenBudget ?? 4000;
    const seeds = this.graph.findSeeds(
      request.task,
      request.focusFiles,
      request.focusSymbols
    );
    const ranks = this.graph.personalizedPageRank(seeds);
    const compileTimeMs = Math.round(performance.now() - start);

    return packContext(this.graph, {
      task: request.task,
      tokenBudget,
      seeds,
      ranks,
      compileTimeMs,
      minRelevanceScore: request.minRelevanceScore,
      maxSymbols: request.maxSymbols,
      maxPerFile: request.maxPerFile,
      focusFiles: request.focusFiles,
    });
  }

  async expandSymbol(
    repoRoot: string,
    symbolIdOrName: string
  ): Promise<SymbolNode | null> {
    await this.indexRepo(repoRoot);

    const direct = this.graph.nodes.get(symbolIdOrName);
    if (direct) return direct;

    for (const sym of this.graph.nodes.values()) {
      if (
        sym.qualifiedName === symbolIdOrName ||
        sym.name === symbolIdOrName
      ) {
        return sym;
      }
    }
    return null;
  }

  async getGraphSnapshot(repoRoot: string): Promise<GraphSnapshot> {
    await this.indexRepo(repoRoot);
    return {
      nodes: Array.from(this.graph.nodes.values()).map((n) => ({
        id: n.id,
        name: n.qualifiedName,
        kind: n.kind,
        filePath: n.filePath,
        startLine: n.startLine,
        endLine: n.endLine,
        tokensFull: n.tokensFull,
        tokensSig: n.tokensSig,
      })),
      edges: this.graph.edges,
    };
  }
}

async function collectSourceFiles(
  rootDir: string,
  ignoreMatcher: CtxIgnoreMatcher
): Promise<CollectedFile[]> {
  const results: CollectedFile[] = [];

  async function walk(current: string): Promise<void> {
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (IGNORE_DIRS.has(entry.name)) continue;
      const fullPath = path.join(current, entry.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        if (ignoreMatcher.isIgnored(relPath, true)) continue;
        await walk(fullPath);
      } else if (entry.isFile() && detectLanguage(entry.name)) {
        if (ignoreMatcher.isIgnored(relPath, false)) continue;
        const stat = await fs.stat(fullPath);
        results.push({
          absPath: fullPath,
          relPath,
          mtimeMs: stat.mtimeMs,
          size: stat.size,
        });
      }
    }
  }

  await walk(rootDir);
  return results;
}
