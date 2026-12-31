// packages/compiler/dist/watcher.js
import fs from "node:fs";
import path from "node:path";
import { IGNORE_DIRS } from "./compiler.js";
import { CTXIGNORE_FILENAME, loadCtxIgnoreSync } from "./ignore.js";
import { detectLanguage } from "./languages.js";
var RepoWatcher = class {
  compiler;
  absRoot;
  debounceMs;
  onReindex;
  onError;
  fsWatcher = null;
  debounceTimer = null;
  pendingFile = null;
  reindexing = !1;
  needsAnotherPass = !1;
  closed = !1;
  ignoreMatcher;
  status;
  constructor(compiler, repoPath, options = {}) {
    this.compiler = compiler, this.absRoot = path.resolve(repoPath), this.debounceMs = options.debounceMs ?? 250, this.onReindex = options.onReindex, this.onError = options.onError, this.ignoreMatcher = loadCtxIgnoreSync(this.absRoot), this.status = {
      watching: !1,
      repoPath: this.absRoot,
      lastChangedFile: null,
      lastIndexedAt: null,
      reindexCount: 0,
      lastReindexMs: 0
    };
  }
  shouldIgnore(relPath) {
    let normalized = relPath.replace(/\\/g, "/");
    if (normalized === CTXIGNORE_FILENAME)
      return !1;
    let segments = normalized.split("/").filter(Boolean);
    for (let seg of segments)
      if (IGNORE_DIRS.has(seg))
        return !0;
    return this.ignoreMatcher.isIgnored(normalized, !1) ? !0 : detectLanguage(normalized) === null;
  }
  start() {
    return this.fsWatcher && !this.closed ? this.getStatus() : (this.closed = !1, this.ignoreMatcher = loadCtxIgnoreSync(this.absRoot), this.fsWatcher = fs.watch(this.absRoot, { recursive: !0 }, (_eventType, rawFilename) => {
      if (this.closed || !rawFilename)
        return;
      let relPath = String(rawFilename).replace(/\\/g, "/");
      relPath === CTXIGNORE_FILENAME && (this.ignoreMatcher = loadCtxIgnoreSync(this.absRoot)), !this.shouldIgnore(relPath) && (this.pendingFile = relPath, this.debounceTimer && clearTimeout(this.debounceTimer), this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null, this.triggerReindex();
      }, this.debounceMs));
    }), this.fsWatcher.on("error", (err) => {
      this.onError?.(err instanceof Error ? err : new Error(String(err)));
    }), this.status.watching = !0, this.getStatus());
  }
  async triggerReindex() {
    if (this.closed)
      return;
    if (this.reindexing) {
      this.needsAnotherPass = !0;
      return;
    }
    this.reindexing = !0;
    let changedFile = this.pendingFile, start = performance.now();
    try {
      if (await this.compiler.indexRepo(this.absRoot), this.closed)
        return;
      let elapsed = Math.max(1, Math.round(performance.now() - start));
      this.status = {
        watching: !this.closed,
        repoPath: this.absRoot,
        lastChangedFile: changedFile,
        lastIndexedAt: (/* @__PURE__ */ new Date()).toISOString(),
        reindexCount: this.status.reindexCount + 1,
        lastReindexMs: elapsed
      }, this.onReindex?.(this.getStatus());
    } catch (err) {
      this.closed || this.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      this.reindexing = !1, this.needsAnotherPass && !this.closed && (this.needsAnotherPass = !1, this.triggerReindex());
    }
  }
  getStatus() {
    return { ...this.status };
  }
  close() {
    this.closed = !0, this.status.watching = !1, this.debounceTimer && (clearTimeout(this.debounceTimer), this.debounceTimer = null), this.fsWatcher && (this.fsWatcher.close(), this.fsWatcher = null);
  }
};
export {
  RepoWatcher
};
