// packages/compiler/dist/packer.js
import { blend, isTest, pagesIn } from "./rank.js";
import { routeStep } from "./stepRouter.js";
import { countTokens } from "./tokenizer.js";
var DEFAULT_MIN_RELEVANCE_SCORE = 0.3, DEFAULT_MAX_SYMBOLS = 24, DEFAULT_MAX_PER_FILE = 8, CERTAIN_LINK = 0.95, HEADER_TOKENS = 32, CALLEE_SHARE = 0.4, GUESSED_CALLEE_SHARE = 0.15, PIECE_SHARE = 0.25, LIST_SHARE = 0.12, SAME_FILE = 0.92, SMALL_CLASS = 300, DEFAULT_TOKEN_BUDGET = 4e3, CHOSEN_BUDGET = 8e3, TESTS_BUDGET = 1500, TEST_FILES = 2, TESTS_PER_FILE = 2, LIST_FILES = 20, LIST_NAMES = 12, SURE_SCORE = 0.4, MIN_LINK = 0.12, MAX_NAMED = 8;
function namedSymbols(sorted, task, focusSymbols = []) {
  let chosen = chosenSymbols(sorted, focusSymbols), words = new Set((task.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? []).filter((w) => /[a-z\d][A-Z]|_|\./.test(w))), pages = new Set(pagesIn(task)), named = sorted.filter((s) => words.has(s.name) || words.has(s.qualifiedName) || pages.has(s.name));
  return new Set([...chosen.symbols, ...named.slice(0, MAX_NAMED)].map((s) => s.id));
}
function chosenSymbols(sorted, focusSymbols) {
  let symbols = /* @__PURE__ */ new Set(), notFound = [];
  for (let asked of focusSymbols) {
    let want = asked.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase(), inFile = (s, file2) => s.filePath.toLowerCase() === file2 || s.filePath.toLowerCase().endsWith(`/${file2}`), direct = sorted.filter((s) => s.id.toLowerCase() === want), at = /^(.+?):(?:.*:)?(\d+)$/.exec(want), line = at ? Number(at[2]) : 0, byLine = at ? sorted.filter((s) => inFile(s, at[1]) && s.startLine <= line && s.endLine >= line).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine) || b.startLine - a.startLine).slice(0, 1) : [], [file, name] = want.includes("::") ? [want.split("::")[0], want.split("::")[1].replace(/:\d+$/, "")] : ["", want], byName = sorted.filter((s) => (!file || inFile(s, file)) && (s.name.toLowerCase() === name || s.qualifiedName.toLowerCase() === name)), found = [direct, byLine, byName].find((l) => l.length > 0) ?? [];
    found.length === 0 && notFound.push(asked);
    for (let s of found.slice(0, MAX_NAMED))
      symbols.add(s);
  }
  return { symbols: Array.from(symbols), notFound };
}
function calledBy(graph, sym) {
  let calls = (graph.outgoing.get(sym.id) ?? []).filter((e) => (e.kind === "calls" || e.kind === "calls_endpoint") && e.weight >= CERTAIN_LINK);
  return new Set(calls.map((e) => e.to));
}
var sizes = /* @__PURE__ */ new WeakMap();
function allTokens(graph) {
  let n = sizes.get(graph);
  return n === void 0 && (n = Array.from(graph.files.values()).reduce((sum, f) => sum + f.rawTokens, 0), sizes.set(graph, n)), n;
}
var bareName = (file) => (file.split("/").pop() ?? "").replace(/\.[^.]+$/, "").replace(/^[Tt]est_?|[._-]?[Tt]ests?$|[._-]?[Ss]pecs?$/g, "").toLowerCase();
function testsOf(graph, chosen, scoreOf) {
  let code = chosen.filter((s) => !isTest(s.filePath)), ids = new Set(code.map((s) => s.id)), near = new Set(code.flatMap((s) => (graph.files.get(s.filePath)?.symbolIds ?? []).filter((id) => {
    let o = graph.nodes.get(id);
    return o !== void 0 && (contains(o, s) || o.qualifiedName.split(".")[0] === s.qualifiedName.split(".")[0]);
  }))), names = new Map(code.map((s) => [bareName(s.filePath), s.filePath.split("/").pop()])), found = [];
  for (let [filePath, info] of graph.files) {
    if (!isTest(filePath))
      continue;
    let symbols = info.symbolIds.map((id) => graph.nodes.get(id)).filter((s) => s !== void 0), uses = (s) => (graph.outgoing.get(s.id) ?? []).reduce((n, e) => n + (e.kind === "git_cochange" || e.kind === "imports" ? 0 : ids.has(e.to) ? 2 : near.has(e.to) ? 1 : 0), 0), byName = names.get(bareName(filePath)), links = symbols.reduce((n, s) => n + uses(s), 0);
    if (!byName && links === 0)
      continue;
    let group = symbols.find((s) => s.kind === "class"), tests = symbols.filter((s) => s.kind === "method" || s.kind === "function" || s.name.startsWith("test: ")).sort((a, b) => scoreOf(b) + 0.2 * Math.min(uses(b), 3) - (scoreOf(a) + 0.2 * Math.min(uses(a), 3)));
    found.push({ tested: byName ?? code[0].filePath.split("/").pop(), value: (byName ? 100 : 0) + links, symbols: [...group ? [group] : [], ...tests.slice(0, TESTS_PER_FILE)] });
  }
  let sure = found.filter((f) => f.value >= 100);
  return (sure.length > 0 ? sure : found.filter((f) => f.value >= 2)).sort((a, b) => b.value - a.value).slice(0, TEST_FILES);
}
function membersOf(graph, sym) {
  if (sym.kind === "function" || sym.kind === "method")
    return [];
  let inside = (graph.files.get(sym.filePath)?.symbolIds ?? []).map((id) => graph.nodes.get(id)).filter((s) => s !== void 0 && s !== sym && contains(sym, s) && !contains(s, sym)).sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  return inside.filter((s) => !inside.some((o) => o !== s && contains(o, s)));
}
function withExport(sym, code) {
  if (!sym.exportText)
    return code;
  let at = sym.docComment && code.startsWith(`${sym.docComment}
`) ? sym.docComment.length + 1 : 0;
  return /^\s*[/*]/.test(code.slice(at)) ? code : code.slice(0, at) + sym.exportText + code.slice(at);
}
var docLines = (s) => s.docComment ? s.docComment.split(`
`).length : 0;
function outline(sym, members) {
  let lines = (sym.docComment ? sym.body.slice(sym.docComment.length + 1) : sym.body).split(`
`), out = [], next = sym.startLine;
  for (let m of members) {
    if (m.startLine < next)
      continue;
    out.push(...lines.slice(next - sym.startLine, Math.max(next, m.startLine - docLines(m)) - sym.startLine));
    let first = lines[m.startLine - sym.startLine] ?? "";
    if (m.endLine - m.startLine < 2)
      out.push(...lines.slice(m.startLine - sym.startLine, m.endLine + 1 - sym.startLine));
    else {
      let header = m.signature.split(`
`).slice(docLines(m)).join(" ").replace(/\s+/g, " ").replace(/\s*\{ \/\* \.\.\. \*\/ \}$|:? \.\.\.$/, "");
      out.push(`${/^\s*/.exec(first)?.[0] ?? ""}${header.trim()} ... // ${m.startLine}-${m.endLine}`);
    }
    next = m.endLine + 1;
  }
  return out.push(...lines.slice(next - sym.startLine)), out.filter((l, i) => l.trim() !== "" || (out[i - 1] ?? "").trim() !== "").join(`
`);
}
function packContext(graph, options) {
  let { task, ranking, compileTimeMs } = options, minScore = options.minRelevanceScore ?? DEFAULT_MIN_RELEVANCE_SCORE, maxSymbols = options.maxSymbols ?? DEFAULT_MAX_SYMBOLS, maxPerFile = options.maxPerFile ?? DEFAULT_MAX_PER_FILE, focusFiles = [...options.focusFiles ?? [], ...task.match(/[\w./\\-]+\.(?:[cm]?[jt]sx?|py|java|go|rs|cs|php|rb|kt|swift|c|h|cpp|hpp)\b/g) ?? []].map((f) => f.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase()), isFocused = (file) => focusFiles.some((f) => file.toLowerCase() === f || file.toLowerCase().endsWith(`/${f}`)), scores = /* @__PURE__ */ new Map(), best = 0;
  for (let sym of graph.nodes.values()) {
    let s = blend(ranking.signals.get(sym.id)) + (isFocused(sym.filePath) ? 0.5 : 0);
    scores.set(sym.id, s), s > best && (best = s);
  }
  let scoreOf = (s) => best > 0 ? scores.get(s.id) / best : 0, sorted = Array.from(graph.nodes.values()).sort((a, b) => scores.get(b.id) - scores.get(a.id)), excluded = new Set(options.excludeSymbols ?? []), isExcluded = (s) => excluded.has(s.id) || excluded.has(s.qualifiedName) || excluded.has(s.name), { symbols: chosen, notFound } = chosenSymbols(sorted, options.focusSymbols ?? []), named = namedSymbols(sorted, task, options.focusSymbols);
  if (options.shortlist && chosen.length === 0)
    for (let s of sorted)
      named.has(s.id) && scoreOf(s) < SURE_SCORE && !pagesIn(task).includes(s.name) && named.delete(s.id);
  let isChoice = !!options.shortlist && chosen.length > 0, chosenTokens = chosen.reduce((sum, s) => sum + s.tokensFull + HEADER_TOKENS, PACKET_HEADER_TOKENS + countTokens(task)), tokenBudget = options.tokenBudget ?? (isChoice ? Math.min(CHOSEN_BUDGET, Math.max(DEFAULT_TOKEN_BUDGET, chosenTokens + TESTS_BUDGET)) : DEFAULT_TOKEN_BUDGET), main = sorted.find((s) => named.has(s.id)) ?? (best > 0 ? sorted[0] : void 0), callees = main ? calledBy(graph, main) : /* @__PURE__ */ new Set(), sure = main !== void 0 && named.has(main.id), calleeBudget = tokenBudget * (isChoice ? GUESSED_CALLEE_SHARE : sure ? CALLEE_SHARE : GUESSED_CALLEE_SHARE), items = [], selectedIds = /* @__PURE__ */ new Set(), touchedFiles = /* @__PURE__ */ new Set(), fileCounts = /* @__PURE__ */ new Map(), usedTokens = PACKET_HEADER_TOKENS + countTokens(task), tierCounts = [0, 0, 0], waiting = new Map(sorted.filter((s) => named.has(s.id)).map((s) => [s.id, s.tokensSig + HEADER_TOKENS])), send = (sym, limit, why) => {
    if (waiting.delete(sym.id), selectedIds.has(sym.id) || isExcluded(sym) || items.length >= maxSymbols || items.some((it) => it.tier === 1 && !it.isSkeleton && contains(it, sym)))
      return !1;
    let members = membersOf(graph, sym), memberSent = items.some((it) => contains(sym, it)), kept = Array.from(waiting.values()).reduce((sum, tokens) => sum + tokens, 0), left = tokenBudget - usedTokens - HEADER_TOKENS, chosen2 = fitPiece(sym, members, memberSent, Math.min(limit, left - kept)) ?? (named.has(sym.id) || sym === main ? fitPiece(sym, members, memberSent, left) : null);
    if (!chosen2)
      return !1;
    let item = {
      symbolId: sym.id,
      name: sym.qualifiedName,
      kind: sym.kind,
      filePath: sym.filePath,
      startLine: sym.startLine,
      endLine: sym.endLine,
      tier: chosen2.tier,
      ...chosen2.isSkeleton ? { isSkeleton: !0 } : {},
      ...chosen2.isOutline ? { isOutline: !0 } : {},
      score: Number(scoreOf(sym).toFixed(3)),
      tokens: chosen2.tokens + (sym.exportText ? 2 : 0),
      reason: why ?? whyChosen(graph, ranking, sym, { main, named, callees, items, focused: isFocused(sym.filePath) }),
      matched: ranking.matched.get(sym.id) ?? [],
      ...named.has(sym.id) ? { named: !0 } : {},
      content: withExport(sym, chosen2.content)
    };
    return items.push(item), selectedIds.add(sym.id), touchedFiles.add(sym.filePath), fileCounts.set(sym.filePath, (fileCounts.get(sym.filePath) ?? 0) + 1), usedTokens += item.tokens + countTokens(`${itemHeader(item)}

`), tierCounts[chosen2.tier - 1]++, !0;
  }, canChoose = !!options.shortlist && focusFiles.length === 0 && allTokens(graph) > tokenBudget, isList = canChoose && !sure;
  if (isChoice) {
    for (let sym of [...chosen].sort((a, b) => a.tokensFull - b.tokensFull))
      send(sym, tokenBudget);
    let room = TESTS_BUDGET;
    for (let { tested, symbols } of testsOf(graph, chosen, scoreOf))
      for (let sym of symbols) {
        let before = usedTokens;
        room > 0 && send(sym, room, `tests ${tested}`), room -= usedTokens - before;
      }
  } else if (!isList) {
    main && send(main, tokenBudget);
    for (let sym of sorted)
      named.has(sym.id) && send(sym, tokenBudget);
  }
  for (let sym of sorted) {
    if (isList || !callees.has(sym.id) || !sure && scoreOf(sym) < minScore)
      continue;
    if ((canChoose || isChoice) && calleeBudget <= 0)
      break;
    let before = usedTokens;
    send(sym, Math.max(calleeBudget, sym.tokensSig)), calleeBudget -= usedTokens - before;
  }
  let list = tokenBudget * LIST_SHARE, fits = (sym) => {
    let s = ranking.signals.get(sym.id);
    return scoreOf(sym) >= minScore && (s.words > 0 || s.links >= MIN_LINK || isFocused(sym.filePath));
  }, rest = sorted.slice(0, 400).filter((s) => !selectedIds.has(s.id) && fits(s));
  for (; !canChoose && !isChoice && rest.length > 0 && items.length < maxSymbols && usedTokens < tokenBudget - list; ) {
    let at = 0, top = -1;
    rest.forEach((s, i) => {
      let value = scoreOf(s) * SAME_FILE ** (fileCounts.get(s.filePath) ?? 0);
      value > top && ([at, top] = [i, value]);
    });
    let [sym] = rest.splice(at, 1);
    (fileCounts.get(sym.filePath) ?? 0) >= maxPerFile && !isFocused(sym.filePath) || send(sym, Math.min(tokenBudget * PIECE_SHARE, tokenBudget - list - usedTokens));
  }
  let otherPlaces = isChoice ? [] : listOtherPlaces(sorted.filter((s) => !selectedIds.has(s.id) && !isExcluded(s) && !items.some((it) => it.tier === 1 && contains(it, s))), ranking, scoreOf, tokenBudget - usedTokens, canChoose, isList);
  usedTokens += countTokens(formatOtherPlaces(otherPlaces, isList));
  let rawBaselineTokens = 0;
  for (let filePath of touchedFiles)
    rawBaselineTokens += graph.files.get(filePath)?.rawTokens ?? 0;
  rawBaselineTokens < usedTokens && (rawBaselineTokens = usedTokens);
  let tokensSaved = Math.max(0, rawBaselineTokens - usedTokens), savingsPercent = rawBaselineTokens > 0 ? Number((tokensSaved / rawBaselineTokens * 100).toFixed(1)) : 0, activeEdges = graph.edges.filter((e) => selectedIds.has(e.from) && selectedIds.has(e.to)), crossFileHops = activeEdges.filter((e) => {
    let fromFile = graph.nodes.get(e.from)?.filePath, toFile = graph.nodes.get(e.to)?.filePath;
    return fromFile && toFile && fromFile !== toFile;
  }).length, complexityScore = computeComplexityScore(items.length, touchedFiles.size, crossFileHops, activeEdges.length), metrics = {
    complexityScore,
    totalIndexedFiles: graph.files.size,
    totalIndexedSymbols: graph.nodes.size,
    totalEdges: graph.edges.length,
    selectedSymbols: items.length,
    crossFileHops,
    tier1Count: tierCounts[0],
    tier2Count: tierCounts[1],
    tier3Count: tierCounts[2],
    recommendedModelTier: complexityScore >= 0.55 ? "frontier" : "fast"
  }, formattedPacket = formatCompiledPacket(task, items, usedTokens, tokenBudget, rawBaselineTokens, savingsPercent, metrics, otherPlaces, isList, notFound);
  return {
    task,
    tokenBudget,
    usedTokens,
    rawBaselineTokens,
    tokensSaved,
    savingsPercent,
    compileTimeMs,
    items,
    otherPlaces,
    ...isList ? { isList } : {},
    ...notFound.length > 0 ? { notFound } : {},
    formattedPacket,
    metrics,
    activeEdges
  };
}
var PACKET_HEADER_TOKENS = 50, TIER_LABELS = {
  1: "full",
  2: "signature",
  3: "stub"
};
function contains(outer, inner) {
  return outer.filePath === inner.filePath && outer.startLine <= inner.startLine && outer.endLine >= inner.endLine;
}
function itemHeader(item) {
  return `// [${item.isSkeleton ? "skeleton" : item.isOutline ? "outline" : TIER_LABELS[item.tier]}] ${item.filePath}:${item.startLine}-${item.endLine} ${item.name}${item.reason ? ` - ${item.reason}` : ""}`;
}
function fitPiece(sym, members, memberSent, limit) {
  if (members.length > 0 && (memberSent || sym.tokensFull > SMALL_CLASS)) {
    let content = outline(sym, members), tokens = countTokens(content);
    if (tokens <= limit)
      return { tier: 2, isOutline: !0, tokens, content };
  } else {
    if (sym.tokensFull <= limit)
      return { tier: 1, tokens: sym.tokensFull, content: sym.body };
    if (sym.tokensSkeleton > 0 && sym.tokensSkeleton <= limit && sym.tokensSkeleton < sym.tokensFull)
      return { tier: 1, isSkeleton: !0, tokens: sym.tokensSkeleton, content: sym.skeleton };
  }
  return sym.tokensSig <= limit ? { tier: 2, tokens: sym.tokensSig, content: sym.signature } : sym.tokensStub <= limit ? { tier: 3, tokens: sym.tokensStub, content: sym.typeStub } : null;
}
function whyChosen(graph, ranking, sym, c) {
  let words = ranking.matched.get(sym.id) ?? [], matches = words.length > 0 ? `matches ${words.slice(0, 5).join(", ")}` : "";
  if (c.named.has(sym.id))
    return "named in the request";
  if (sym === c.main)
    return `best match${matches ? `: ${matches.slice(8)}` : ""}`;
  if (c.callees.has(sym.id))
    return `called by ${c.main.qualifiedName}`;
  let s = ranking.signals.get(sym.id);
  if (words.length < 2 && s.links >= MIN_LINK) {
    let sent = new Map(c.items.map((i) => [i.symbolId, i.name])), to = (graph.outgoing.get(sym.id) ?? []).find((e) => e.kind !== "git_cochange" && sent.has(e.to)), from = (graph.incoming.get(sym.id) ?? []).find((e) => e.kind !== "git_cochange" && sent.has(e.from));
    if (from)
      return `${sym.kind === "variable" ? "used by" : from.kind === "references_type" ? "type used by" : "called by"} ${sent.get(from.from)}`;
    if (to)
      return `${to.kind === "references_type" ? "uses" : "calls"} ${sent.get(to.to)}`;
  }
  return matches || (c.focused ? "in a file the request names" : s.history > s.file ? "changed before by similar work" : "linked to the matches");
}
var MAX_PLACES = 10, NAMES_PER_PLACE = 5;
function listOtherPlaces(left, ranking, scoreOf, room, isLong, isList) {
  let [maxFiles, maxNames] = isLong ? [LIST_FILES, LIST_NAMES] : [MAX_PLACES, NAMES_PER_PLACE], byFile = /* @__PURE__ */ new Map();
  for (let s of left) {
    let g = ranking.signals.get(s.id);
    if (isLong ? g.words + g.file + g.links + g.history === 0 : scoreOf(s) < 0.2 || g.words === 0 && g.links < MIN_LINK && g.history < 0.5)
      continue;
    let own = byFile.get(s.filePath);
    own ? own.length < maxNames && own.push(s) : byFile.size < maxFiles && byFile.set(s.filePath, [s]);
  }
  let out = [];
  for (let [filePath, symbols] of byFile) {
    let place = { filePath, symbols: symbols.map((s) => ({ symbolId: s.id, name: s.qualifiedName, line: s.startLine })) };
    if (countTokens(formatOtherPlaces([...out, place], isList)) > room)
      break;
    out.push(place);
  }
  return out;
}
function formatOtherPlaces(places, isList = !1) {
  return places.length === 0 ? "" : [
    isList ? `

// Likely places, best file first. No code was sent, because the task names none of them. Choose the ones the task is about and call compile_context again with focusSymbols, such as ["${places[0].filePath}:${places[0].symbols[0].line}"]. If none fits, search for other words.` : `

// Not sent, but may matter too (expand_symbols gets their code):`,
    // A list is about names, so a method goes without its class; its line says which one it is.
    ...places.map((p) => `// ${p.filePath}: ${p.symbols.map((s) => `${isList ? s.name.split(/\.(?=[\w$]+$)/).pop() : s.name}:${s.line}`).join(", ")}`)
  ].join(`
`);
}
function computeComplexityScore(selectedSymbols, touchedFiles, crossFileHops, activeEdges) {
  let fileFactor = Math.min(1, touchedFiles / 8), hopFactor = Math.min(1, crossFileHops / 10), symbolFactor = Math.min(1, selectedSymbols / 16), edgeFactor = Math.min(1, activeEdges / 15), raw = 0.35 * hopFactor + 0.3 * fileFactor + 0.2 * symbolFactor + 0.15 * edgeFactor;
  return Number(Math.min(1, raw).toFixed(2));
}
function routeLine(task, complexity, codeTokens) {
  let { step, tier, effort, agent } = routeStep({ task, complexity, codeTokens });
  return tier === "none" ? `${step} step, no model needed` : agent ? `${step} step, ${tier} model, ${effort} effort, subagent ${agent}` : `${step} step, small job, stay in the current chat`;
}
function formatCompiledPacket(task, items, usedTokens, tokenBudget, rawBaselineTokens, savingsPercent, metrics, otherPlaces, isList, notFound) {
  return `${[
    "# Compiled Context Packet",
    `- Task: ${task}`,
    `- Budget: ${usedTokens}/${tokenBudget} tokens (whole files: ${rawBaselineTokens}, saved ${savingsPercent}%)`,
    // Without code there is nothing to judge the size of the job by.
    ...isList ? [] : [`- Route: ${routeLine(task, metrics.complexityScore, rawBaselineTokens)}`],
    ...notFound.length > 0 ? [`- Not found: ${notFound.join(", ")}`] : [],
    ...items.length > 0 ? ["", ""] : []
  ].join(`
`)}${items.map((i) => `${itemHeader(i)}
${i.content}`).join(`

`)}${formatOtherPlaces(otherPlaces, isList)}`;
}
export {
  DEFAULT_MAX_PER_FILE,
  DEFAULT_MAX_SYMBOLS,
  DEFAULT_MIN_RELEVANCE_SCORE,
  DEFAULT_TOKEN_BUDGET,
  formatOtherPlaces,
  itemHeader,
  packContext,
  withExport
};
