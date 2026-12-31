// packages/compiler/dist/graph.js
import path from "node:path";
import { BUILT_IN, hasRules, moduleNames, SHARED_FOLDER } from "./languages.js";
import { joinRoutePrefix } from "./parser.js";
var CodeGraph = class {
  nodes = /* @__PURE__ */ new Map();
  files = /* @__PURE__ */ new Map();
  edges = [];
  outgoing = /* @__PURE__ */ new Map();
  incoming = /* @__PURE__ */ new Map();
  nameToIds = /* @__PURE__ */ new Map();
  addFile(file, symbols) {
    this.files.set(file.filePath, file);
    for (let sym of symbols) {
      this.nodes.set(sym.id, sym);
      let list = this.nameToIds.get(sym.name) ?? [];
      list.push(sym.id), this.nameToIds.set(sym.name, list);
    }
  }
  buildEdges(coChanges) {
    this.edges.length = 0, this.outgoing.clear(), this.incoming.clear();
    let edgeSet = /* @__PURE__ */ new Set(), addEdge = (from, to, kind, weight) => {
      if (from === to)
        return;
      let key = `${from}->${to}:${kind}`;
      if (edgeSet.has(key))
        return;
      edgeSet.add(key);
      let edge = { from, to, kind, weight };
      this.edges.push(edge);
      let outList = this.outgoing.get(from) ?? [];
      outList.push(edge), this.outgoing.set(from, outList);
      let inList = this.incoming.get(to) ?? [];
      inList.push(edge), this.incoming.set(to, inList);
    }, fileImportedTargets = /* @__PURE__ */ new Map(), byModule = this.filesByModule();
    for (let [filePath, info] of this.files.entries()) {
      let targets = /* @__PURE__ */ new Set();
      for (let imp of info.imports) {
        if (hasRules(info.language)) {
          for (let name of moduleNames(imp, info.language))
            byModule.get(name)?.forEach((f) => targets.add(f));
          continue;
        }
        let resolved = this.resolveImportPath(filePath, imp);
        resolved && targets.add(resolved);
      }
      fileImportedTargets.set(filePath, targets);
    }
    let fileMountPrefixes = /* @__PURE__ */ new Map();
    for (let [filePath, info] of this.files.entries()) {
      let mounts = info.routerMounts ?? [];
      if (mounts.length === 0)
        continue;
      let importedFiles = fileImportedTargets.get(filePath) ?? /* @__PURE__ */ new Set(), bindings = info.importBindings ?? {};
      for (let mount of mounts) {
        let baseName = mount.targetName.split(".")[0] ?? mount.targetName, resolvedTarget = null, boundSpec = mount.spec ?? bindings[baseName];
        if (boundSpec && (resolvedTarget = this.resolveImportPath(filePath, boundSpec), !resolvedTarget && boundSpec.includes("."))) {
          let modOnly = boundSpec.slice(0, boundSpec.lastIndexOf("."));
          resolvedTarget = this.resolveImportPath(filePath, modOnly);
        }
        if (!resolvedTarget) {
          let baseLower = baseName.toLowerCase().replace(/router$|bp$|routes?$/, "");
          for (let impFile of importedFiles) {
            let stem = path.posix.basename(impFile, path.posix.extname(impFile)).toLowerCase();
            if (stem === baseName.toLowerCase() || baseLower.length >= 2 && stem === baseLower) {
              resolvedTarget = impFile;
              break;
            }
          }
        }
        if (resolvedTarget) {
          let set = fileMountPrefixes.get(resolvedTarget) ?? /* @__PURE__ */ new Set();
          set.add(mount.prefix), fileMountPrefixes.set(resolvedTarget, set);
        }
      }
    }
    let routeToHandlerIds = /* @__PURE__ */ new Map(), registerRouteHandler = (route, symId) => {
      let list = routeToHandlerIds.get(route) ?? [];
      list.includes(symId) || (list.push(symId), routeToHandlerIds.set(route, list));
    };
    for (let sym of this.nodes.values()) {
      let externalPrefixes = fileMountPrefixes.get(sym.filePath), effectiveRoutes = new Set(sym.definedRoutes ?? []);
      if (externalPrefixes && sym.definedRoutes && sym.definedRoutes.length > 0) {
        for (let rawRoute of sym.definedRoutes)
          for (let prefix of externalPrefixes)
            effectiveRoutes.add(joinRoutePrefix(prefix, rawRoute));
        sym.definedRoutes = Array.from(effectiveRoutes);
      }
      for (let route of effectiveRoutes)
        registerRouteHandler(route, sym.id);
    }
    for (let sym of this.nodes.values()) {
      let importedFiles = fileImportedTargets.get(sym.filePath) ?? /* @__PURE__ */ new Set();
      for (let refName of sym.referencedNames) {
        let candidateIds = this.nameToIds.get(refName);
        if (!candidateIds || candidateIds.length === 0)
          continue;
        let prioritized = candidateIds.filter((cid) => {
          let target = this.nodes.get(cid);
          return target ? target.filePath === sym.filePath || importedFiles.has(target.filePath) || SHARED_FOLDER.has(sym.language) && target.language === sym.language && path.posix.dirname(target.filePath) === path.posix.dirname(sym.filePath) : !1;
        }), guessed = hasRules(sym.language) ? candidateIds.length === 1 && !BUILT_IN.has(refName) ? candidateIds : [] : candidateIds.filter((id) => this.nodes.get(id)?.kind !== "variable").slice(0, 3), targets = prioritized.length > 0 ? prioritized : guessed;
        for (let targetId of targets) {
          let target = this.nodes.get(targetId);
          if (!target)
            continue;
          let isType = target.kind === "interface" || target.kind === "type" || target.kind === "enum" || target.kind === "variable";
          addEdge(sym.id, targetId, isType ? "references_type" : "calls", prioritized.length > 0 ? 1 : 0.45);
        }
      }
      for (let calledRoute of sym.calledRoutes ?? []) {
        let exactHandlers = routeToHandlerIds.get(calledRoute);
        if (exactHandlers) {
          for (let handlerId of exactHandlers)
            addEdge(sym.id, handlerId, "calls_endpoint", 1.25);
          continue;
        }
        for (let [defRoute, handlerIds] of routeToHandlerIds.entries())
          if (defRoute.length >= 5 && (calledRoute.endsWith(defRoute) || defRoute.endsWith(calledRoute)))
            for (let handlerId of handlerIds)
              addEdge(sym.id, handlerId, "calls_endpoint", 0.95);
      }
    }
    for (let pair of coChanges) {
      let infoA = this.files.get(pair.fileA), infoB = this.files.get(pair.fileB);
      if (!infoA || !infoB)
        continue;
      let symsA = infoA.symbolIds.slice(0, 2), symsB = infoB.symbolIds.slice(0, 2);
      for (let a of symsA)
        for (let b of symsB)
          addEdge(a, b, "git_cochange", pair.weight * 0.5), addEdge(b, a, "git_cochange", pair.weight * 0.5);
    }
  }
  /** Files under their own name and under their folder's name, for languages whose imports name modules. */
  filesByModule() {
    let out = /* @__PURE__ */ new Map();
    for (let [file, { language }] of this.files) {
      if (!hasRules(language))
        continue;
      let { name, dir } = path.posix.parse(file);
      for (let key of /* @__PURE__ */ new Set([name, path.posix.basename(dir)]))
        key && out.set(key, [...out.get(key) ?? [], file]);
    }
    return out;
  }
  /** The defining file and every file that imports it, directly or through other files. */
  filesReaching(target) {
    let importers = /* @__PURE__ */ new Map();
    for (let [file, info] of this.files)
      for (let spec of [...info.imports, ...Object.values(info.importBindings ?? {})]) {
        let to = this.resolveImportPath(file, spec);
        to && importers.set(to, [...importers.get(to) ?? [], file]);
      }
    let reached = /* @__PURE__ */ new Set([target]);
    for (let file of reached)
      for (let f of importers.get(file) ?? [])
        reached.add(f);
    return reached;
  }
  /** The module `name` is imported from in `file`, when that module is not found among the indexed files. */
  unresolvedImport(file, source, name) {
    let word = `(?<![\\w$])${name.replace(/\$/g, "\\$")}(?![\\w$])`, patterns = file.endsWith(".py") ? [`from\\s+([\\w.]+)\\s+import\\s+(?:\\([^)]*?|[^\\n]*?)${word}`] : [
      `(?:import|export)\\s[^;"'\`]*?${word}[^;"'\`]*?from\\s*["']([^"']+)["']`,
      `\\{[^{}]*?${word}[^{}]*?\\}\\s*=\\s*(?:await\\s+import|require)\\s*\\(\\s*["']([^"']+)["']`
    ];
    for (let p of patterns)
      for (let m of source.matchAll(new RegExp(p, "g")))
        if (!this.resolveImportPath(file, m[1]))
          return m[1];
    return null;
  }
  baseNames = null;
  /** Files by their name without the folder, so that not every import looks at every file. */
  byBaseName() {
    if (this.baseNames?.files !== this.files.size) {
      let names = /* @__PURE__ */ new Map();
      for (let file of this.files.keys()) {
        let name = path.posix.basename(file);
        names.set(name, [...names.get(name) ?? [], file]);
      }
      this.baseNames = { files: this.files.size, names };
    }
    return this.baseNames.names;
  }
  resolveImportPath(fromFile, specifier) {
    let normalizedFrom = fromFile.replace(/\\/g, "/"), fromDir = path.posix.dirname(normalizedFrom);
    if (normalizedFrom.endsWith(".py")) {
      let cleaned = specifier.replace(/^\.+/, "").replace(/\./g, "/");
      if (!cleaned)
        return null;
      let topDir = normalizedFrom.includes("/") ? normalizedFrom.split("/")[0] : "", candidates2 = [
        path.posix.normalize(path.posix.join(fromDir, `${cleaned}.py`)),
        path.posix.normalize(path.posix.join(fromDir, cleaned, "__init__.py")),
        `${cleaned}.py`,
        `${cleaned}/__init__.py`,
        ...topDir ? [`${topDir}/${cleaned}.py`, `${topDir}/${cleaned}/__init__.py`] : []
      ];
      for (let cand of candidates2)
        if (this.files.has(cand))
          return cand;
      return null;
    }
    if (normalizedFrom.endsWith(".java")) {
      let suffix = `${specifier.replace(/\./g, "/")}.java`;
      return (this.byBaseName().get(path.posix.basename(suffix)) ?? []).find((file) => file === suffix || file.endsWith(`/${suffix}`)) ?? null;
    }
    let stripped = specifier.replace(/\.(js|jsx|mjs|cjs)$/, ""), bases = [];
    if (specifier.startsWith("."))
      bases.push(path.posix.normalize(path.posix.join(fromDir, stripped)));
    else if (/^[@~]\//.test(specifier))
      for (let dir = fromDir; bases.push(path.posix.join(dir, "src", stripped.slice(2)), path.posix.join(dir, stripped.slice(2))), !(dir === "." || dir === "/"); dir = path.posix.dirname(dir))
        ;
    let candidates = bases.flatMap((base) => [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.jsx`,
      `${base}.py`,
      `${base}/index.ts`,
      `${base}/index.tsx`,
      `${base}/index.js`
    ]);
    for (let cand of candidates)
      if (this.files.has(cand))
        return cand;
    return null;
  }
  /**
   * Runs Personalized PageRank starting from the seed distribution.
   * Traverses both outgoing (callees/types) and damped incoming (callers) edges.
   */
  personalizedPageRank(seeds, damping = 0.85, iterations = 20) {
    let ids = Array.from(this.nodes.keys());
    if (ids.length === 0)
      return /* @__PURE__ */ new Map();
    let at = new Map(ids.map((id, i) => [id, i])), from = ids.map((id) => {
      let next = [], share = [];
      for (let e of this.outgoing.get(id) ?? [])
        at.has(e.to) && (next.push(at.get(e.to)), share.push(e.weight));
      for (let e of this.incoming.get(id) ?? [])
        at.has(e.from) && (next.push(at.get(e.from)), share.push(e.weight * 0.55));
      let total = share.reduce((a, b) => a + b, 0);
      return { next, share: share.map((w) => w / total) };
    }), start = Float64Array.from(ids, (id) => seeds.get(id) ?? 0), now = start;
    for (let iter = 0; iter < iterations; iter++) {
      let next = new Float64Array(ids.length), loose = 0;
      from.forEach((links, i) => {
        now[i] !== 0 && (links.next.length === 0 && (loose += now[i]), links.next.forEach((to, k) => next[to] += damping * now[i] * links.share[k]));
      });
      for (let i = 0; i < next.length; i++)
        next[i] += (1 - damping + damping * loose) * start[i];
      now = next;
    }
    let rank = new Map(ids.map((id, i) => [id, now[i]]));
    for (let id of ids) {
      let inDegree = this.incoming.get(id)?.length ?? 0;
      if (inDegree > 0) {
        let damped = (rank.get(id) ?? 0) / Math.pow(1 + inDegree / 6, 0.55);
        rank.set(id, damped);
      }
    }
    return rank;
  }
};
function tokenizeQuery(text) {
  let raw = text.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2), stopWords = /* @__PURE__ */ new Set([
    "the",
    "and",
    "for",
    "with",
    "that",
    "this",
    "from",
    "into",
    "when",
    "where",
    "how",
    "what",
    "which",
    "add",
    "fix",
    "update",
    "create",
    "make",
    "use",
    "src",
    "ts",
    "js",
    "py"
  ]);
  return Array.from(new Set(raw.filter((t) => !stopWords.has(t))));
}
export {
  CodeGraph,
  tokenizeQuery
};
