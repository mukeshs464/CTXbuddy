import type { CodeGraph } from "./graph.js";
import { blend, isTest, pagesIn, type Ranking } from "./rank.js";
import { routeStep } from "./stepRouter.js";
import { countTokens } from "./tokenizer.js";
import type {
  CompiledItem,
  CompileResult,
  GraphEdge,
  GraphMetrics,
  OtherPlace,
  ResolutionTier,
  SymbolNode,
} from "./types.js";

/** Pieces that score below this share of the best one are left out. */
export const DEFAULT_MIN_RELEVANCE_SCORE = 0.3;
export const DEFAULT_MAX_SYMBOLS = 24;
export const DEFAULT_MAX_PER_FILE = 8;

/** Links below this are guesses from a common name (`text`, `json`), not a call that was resolved. */
const CERTAIN_LINK = 0.95;
/** About what the line above a symbol costs. */
const HEADER_TOKENS = 32;
/** Shares of the budget: what the best match calls, one piece nobody named, and the list of other places. */
const CALLEE_SHARE = 0.4;
/** The same when the request names no function: the best match is then a guess, and so is what it calls. */
const GUESSED_CALLEE_SHARE = 0.15;
const PIECE_SHARE = 0.25;
const LIST_SHARE = 0.12;
/** Every piece already sent from a file makes the next one from it this much less likely. */
const SAME_FILE = 0.92;
/** A class up to this size is sent as it is, a longer one as an outline. */
const SMALL_CLASS = 300;
export const DEFAULT_TOKEN_BUDGET = 4000;
/** Code that the caller chose itself may take this much when it set no budget: it would open the files next. */
const CHOSEN_BUDGET = 8000;
/** Room for the tests of the chosen code. Without them the caller opens the whole test file. */
const TESTS_BUDGET = 1500;
const TEST_FILES = 2;
const TESTS_PER_FILE = 2;
/** The list to choose from. In 77 real commits, a longer one held little more of the code that changed. */
const LIST_FILES = 20;
const LIST_NAMES = 12;
/** A function named in passing is no start: `DevBuddy` in a request can be the product and not the class. */
const SURE_SCORE = 0.4;
/** A symbol without a word of the request needs a link to the matches at least this strong. */
const MIN_LINK = 0.12;

export interface PackOptions {
  task: string;
  /** Default: 4000, or up to 8000 for code chosen from a list. */
  tokenBudget?: number;
  shortlist?: boolean;
  ranking: Ranking;
  compileTimeMs: number;
  minRelevanceScore?: number;
  maxSymbols?: number;
  maxPerFile?: number;
  focusFiles?: string[];
  focusSymbols?: string[];
  excludeSymbols?: string[];
}

/** Most symbols that count as named by the request: a common method name can match many. */
const MAX_NAMED = 8;

/**
 * The symbols the request names: focus symbols, `camelCase`, `snake_case` or `Class.method` words in
 * the task, and pages like `GET /api/orders`. A plain word (`read`, `orders`) is not a name.
 */
function namedSymbols(sorted: SymbolNode[], task: string, focusSymbols: string[] = []): Set<string> {
  const chosen = chosenSymbols(sorted, focusSymbols);
  const words = new Set(
    (task.match(/[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*/g) ?? []).filter((w) => /[a-z\d][A-Z]|_|\./.test(w))
  );
  const pages = new Set(pagesIn(task));
  const named = sorted.filter(
    (s) =>
      words.has(s.name) ||
      words.has(s.qualifiedName) ||
      pages.has(s.name)
  );
  return new Set([...chosen.symbols, ...named.slice(0, MAX_NAMED)].map((s) => s.id));
}

/** The symbols meant by `focusSymbols`: an id, a name, `Class.method`, or `src/file.ts:12` from a list. */
function chosenSymbols(sorted: SymbolNode[], focusSymbols: string[]): { symbols: SymbolNode[]; notFound: string[] } {
  const symbols = new Set<SymbolNode>();
  const notFound: string[] = [];
  for (const asked of focusSymbols) {
    const want = asked.trim().replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
    const inFile = (s: SymbolNode, file: string) => s.filePath.toLowerCase() === file || s.filePath.toLowerCase().endsWith(`/${file}`);
    const direct = sorted.filter((s) => s.id.toLowerCase() === want);
    const at = /^(.+?):(?:.*:)?(\d+)$/.exec(want);
    const line = at ? Number(at[2]) : 0;
    // A line that moved since the list was made is still inside the same function most of the time.
    const byLine = at ? sorted.filter((s) => inFile(s, at[1]) && s.startLine <= line && s.endLine >= line).sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine) || b.startLine - a.startLine).slice(0, 1) : [];
    const [file, name] = want.includes("::") ? [want.split("::")[0], want.split("::")[1].replace(/:\d+$/, "")] : ["", want];
    const byName = sorted.filter((s) => (!file || inFile(s, file)) && (s.name.toLowerCase() === name || s.qualifiedName.toLowerCase() === name));
    const found = [direct, byLine, byName].find((l) => l.length > 0) ?? [];
    if (found.length === 0) notFound.push(asked);
    for (const s of found.slice(0, MAX_NAMED)) symbols.add(s);
  }
  return { symbols: Array.from(symbols), notFound };
}

function calledBy(graph: CodeGraph, sym: SymbolNode): Set<string> {
  const calls = (graph.outgoing.get(sym.id) ?? []).filter(
    (e) => (e.kind === "calls" || e.kind === "calls_endpoint") && e.weight >= CERTAIN_LINK
  );
  return new Set(calls.map((e) => e.to));
}

const sizes = new WeakMap<CodeGraph, number>();

function allTokens(graph: CodeGraph): number {
  let n = sizes.get(graph);
  if (n === undefined) {
    n = Array.from(graph.files.values()).reduce((sum, f) => sum + f.rawTokens, 0);
    sizes.set(graph, n);
  }
  return n;
}

const bareName = (file: string): string =>
  (file.split("/").pop() ?? "").replace(/\.[^.]+$/, "").replace(/^[Tt]est_?|[._-]?[Tt]ests?$|[._-]?[Ss]pecs?$/g, "").toLowerCase();

/** For the chosen code, the test files that go with it: each with its class, and the tests closest to the change. */
function testsOf(graph: CodeGraph, chosen: SymbolNode[], scoreOf: (s: SymbolNode) => number): Array<{ tested: string; symbols: SymbolNode[] }> {
  const code = chosen.filter((s) => !isTest(s.filePath));
  const ids = new Set(code.map((s) => s.id));
  // A test often calls another method of the same class.
  const near = new Set(code.flatMap((s) => (graph.files.get(s.filePath)?.symbolIds ?? []).filter((id) => {
    const o = graph.nodes.get(id);
    return o !== undefined && (contains(o, s) || o.qualifiedName.split(".")[0] === s.qualifiedName.split(".")[0]);
  })));
  const names = new Map(code.map((s) => [bareName(s.filePath), s.filePath.split("/").pop() as string]));
  const found: Array<{ tested: string; value: number; symbols: SymbolNode[] }> = [];
  for (const [filePath, info] of graph.files) {
    if (!isTest(filePath)) continue;
    const symbols = info.symbolIds.map((id) => graph.nodes.get(id)).filter((s): s is SymbolNode => s !== undefined);
    const uses = (s: SymbolNode) =>
      (graph.outgoing.get(s.id) ?? []).reduce((n, e) => n + (e.kind === "git_cochange" || e.kind === "imports" ? 0 : ids.has(e.to) ? 2 : near.has(e.to) ? 1 : 0), 0);
    const byName = names.get(bareName(filePath));
    const links = symbols.reduce((n, s) => n + uses(s), 0);
    if (!byName && links === 0) continue;
    const group = symbols.find((s) => s.kind === "class");
    const tests = symbols
      .filter((s) => s.kind === "method" || s.kind === "function" || s.name.startsWith("test: "))
      .sort((a, b) => scoreOf(b) + 0.2 * Math.min(uses(b), 3) - (scoreOf(a) + 0.2 * Math.min(uses(a), 3)));
    found.push({ tested: byName ?? (code[0].filePath.split("/").pop() as string), value: (byName ? 100 : 0) + links, symbols: [...(group ? [group] : []), ...tests.slice(0, TESTS_PER_FILE)] });
  }
  // One link can be chance: a file that is only linked counts when no test has the name of the code.
  const sure = found.filter((f) => f.value >= 100);
  return (sure.length > 0 ? sure : found.filter((f) => f.value >= 2)).sort((a, b) => b.value - a.value).slice(0, TEST_FILES);
}

/** The symbols inside `sym`, without those inside one of them. */
function membersOf(graph: CodeGraph, sym: SymbolNode): SymbolNode[] {
  if (sym.kind === "function" || sym.kind === "method") return [];
  const inside = (graph.files.get(sym.filePath)?.symbolIds ?? [])
    .map((id) => graph.nodes.get(id))
    .filter((s): s is SymbolNode => s !== undefined && s !== sym && contains(sym, s) && !contains(s, sym))
    .sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine);
  return inside.filter((s) => !inside.some((o) => o !== s && contains(o, s)));
}

/** Code as the file has it, so Claude sees that other files can use it. */
export function withExport(sym: SymbolNode, code: string): string {
  if (!sym.exportText) return code;
  const at = sym.docComment && code.startsWith(`${sym.docComment}\n`) ? sym.docComment.length + 1 : 0;
  // A shortened comment first: no safe place for the word.
  return /^\s*[/*]/.test(code.slice(at)) ? code : code.slice(0, at) + sym.exportText + code.slice(at);
}

const docLines = (s: SymbolNode): number => (s.docComment ? s.docComment.split("\n").length : 0);

/** A class with its fields, and of every method only the first line and where it is. */
function outline(sym: SymbolNode, members: SymbolNode[]): string {
  const lines = (sym.docComment ? sym.body.slice(sym.docComment.length + 1) : sym.body).split("\n");
  const out: string[] = [];
  let next = sym.startLine;
  for (const m of members) {
    if (m.startLine < next) continue; // on the same line as the one before
    out.push(...lines.slice(next - sym.startLine, Math.max(next, m.startLine - docLines(m)) - sym.startLine));
    const first = lines[m.startLine - sym.startLine] ?? "";
    if (m.endLine - m.startLine < 2) {
      out.push(...lines.slice(m.startLine - sym.startLine, m.endLine + 1 - sym.startLine));
    } else {
      const header = m.signature.split("\n").slice(docLines(m)).join(" ").replace(/\s+/g, " ").replace(/\s*\{ \/\* \.\.\. \*\/ \}$|:? \.\.\.$/, "");
      out.push(`${/^\s*/.exec(first)?.[0] ?? ""}${header.trim()} ... // ${m.startLine}-${m.endLine}`);
    }
    next = m.endLine + 1;
  }
  out.push(...lines.slice(next - sym.startLine));
  return out.filter((l, i) => l.trim() !== "" || (out[i - 1] ?? "").trim() !== "").join("\n");
}

export function packContext(
  graph: CodeGraph,
  options: PackOptions
): CompileResult {
  const { task, ranking, compileTimeMs } = options;
  const minScore = options.minRelevanceScore ?? DEFAULT_MIN_RELEVANCE_SCORE;
  const maxSymbols = options.maxSymbols ?? DEFAULT_MAX_SYMBOLS;
  const maxPerFile = options.maxPerFile ?? DEFAULT_MAX_PER_FILE;
  const focusFiles = [...(options.focusFiles ?? []), ...(task.match(/[\w./\\-]+\.(?:[cm]?[jt]sx?|py|java|go|rs|cs|php|rb|kt|swift|c|h|cpp|hpp)\b/g) ?? [])].map((f) =>
    f.replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase()
  );
  const isFocused = (file: string) => focusFiles.some((f) => file.toLowerCase() === f || file.toLowerCase().endsWith(`/${f}`));

  const scores = new Map<string, number>();
  let best = 0;
  for (const sym of graph.nodes.values()) {
    const s = blend(ranking.signals.get(sym.id)!) + (isFocused(sym.filePath) ? 0.5 : 0);
    scores.set(sym.id, s);
    if (s > best) best = s;
  }
  const scoreOf = (s: SymbolNode) => (best > 0 ? scores.get(s.id)! / best : 0);
  const sorted = Array.from(graph.nodes.values()).sort((a, b) => scores.get(b.id)! - scores.get(a.id)!);

  const excluded = new Set(options.excludeSymbols ?? []);
  const isExcluded = (s: SymbolNode) => excluded.has(s.id) || excluded.has(s.qualifiedName) || excluded.has(s.name);
  const { symbols: chosen, notFound } = chosenSymbols(sorted, options.focusSymbols ?? []);
  const named = namedSymbols(sorted, task, options.focusSymbols);
  if (options.shortlist && chosen.length === 0) {
    // One named in passing must not decide what is sent.
    for (const s of sorted) if (named.has(s.id) && scoreOf(s) < SURE_SCORE && !pagesIn(task).includes(s.name)) named.delete(s.id);
  }
  const isChoice = Boolean(options.shortlist) && chosen.length > 0;
  const chosenTokens = chosen.reduce((sum, s) => sum + s.tokensFull + HEADER_TOKENS, PACKET_HEADER_TOKENS + countTokens(task));
  const tokenBudget = options.tokenBudget ?? (isChoice ? Math.min(CHOSEN_BUDGET, Math.max(DEFAULT_TOKEN_BUDGET, chosenTokens + TESTS_BUDGET)) : DEFAULT_TOKEN_BUDGET);
  // The function to start from: one the request names, or else the best match.
  const main = sorted.find((s) => named.has(s.id)) ?? (best > 0 ? sorted[0] : undefined);
  const callees = main ? calledBy(graph, main) : new Set<string>();
  const sure = main !== undefined && named.has(main.id);
  let calleeBudget = tokenBudget * (isChoice ? GUESSED_CALLEE_SHARE : sure ? CALLEE_SHARE : GUESSED_CALLEE_SHARE);

  const items: CompiledItem[] = [];
  const selectedIds = new Set<string>();
  const touchedFiles = new Set<string>();
  const fileCounts = new Map<string, number>();
  // Headers are sent to the model too, so they count against the budget.
  let usedTokens = PACKET_HEADER_TOKENS + countTokens(task);
  const tierCounts = [0, 0, 0];
  // Room for the signature of each named symbol still to come: one long function may not push the
  // others the task names out of the packet.
  const waiting = new Map(sorted.filter((s) => named.has(s.id)).map((s) => [s.id, s.tokensSig + HEADER_TOKENS]));

  const send = (sym: SymbolNode, limit: number, why?: string): boolean => {
    waiting.delete(sym.id);
    if (selectedIds.has(sym.id) || isExcluded(sym) || items.length >= maxSymbols) return false;
    // A method inside a class that is already included in full would be sent twice.
    if (items.some((it) => it.tier === 1 && !it.isSkeleton && contains(it, sym))) return false;
    const members = membersOf(graph, sym);
    const memberSent = items.some((it) => contains(sym, it));
    const kept = Array.from(waiting.values()).reduce((sum, tokens) => sum + tokens, 0);
    const left = tokenBudget - usedTokens - HEADER_TOKENS;
    const chosen =
      fitPiece(sym, members, memberSent, Math.min(limit, left - kept)) ?? (named.has(sym.id) || sym === main ? fitPiece(sym, members, memberSent, left) : null);
    if (!chosen) return false;
    const item: CompiledItem = {
      symbolId: sym.id,
      name: sym.qualifiedName,
      kind: sym.kind,
      filePath: sym.filePath,
      startLine: sym.startLine,
      endLine: sym.endLine,
      tier: chosen.tier,
      ...(chosen.isSkeleton ? { isSkeleton: true } : {}),
      ...(chosen.isOutline ? { isOutline: true } : {}),
      score: Number(scoreOf(sym).toFixed(3)),
      tokens: chosen.tokens + (sym.exportText ? 2 : 0),
      reason: why ?? whyChosen(graph, ranking, sym, { main, named, callees, items, focused: isFocused(sym.filePath) }),
      matched: ranking.matched.get(sym.id) ?? [],
      ...(named.has(sym.id) ? { named: true } : {}),
      content: withExport(sym, chosen.content),
    };
    items.push(item);
    selectedIds.add(sym.id);
    touchedFiles.add(sym.filePath);
    fileCounts.set(sym.filePath, (fileCounts.get(sym.filePath) ?? 0) + 1);
    usedTokens += item.tokens + countTokens(`${itemHeader(item)}\n\n`);
    tierCounts[chosen.tier - 1]++;
    return true;
  };

  // 1. Where to start, 2. everything else the request names, 3. what the first one calls.
  // Without a name to go by, the best match is a guess that is wrong about as often as right. A small
  // project fits as it is; of a larger one the caller gets a list to choose from.
  const canChoose = Boolean(options.shortlist) && focusFiles.length === 0 && allTokens(graph) > tokenBudget;
  const isList = canChoose && !sure;
  if (isChoice) {
    // The shortest first, so that one long function does not leave the others without their code.
    for (const sym of [...chosen].sort((a, b) => a.tokensFull - b.tokensFull)) send(sym, tokenBudget);
    let room = TESTS_BUDGET;
    for (const { tested, symbols } of testsOf(graph, chosen, scoreOf)) {
      for (const sym of symbols) {
        const before = usedTokens;
        if (room > 0) send(sym, room, `tests ${tested}`);
        room -= usedTokens - before;
      }
    }
  } else if (!isList) {
    if (main) send(main, tokenBudget);
    for (const sym of sorted) if (named.has(sym.id)) send(sym, tokenBudget);
  }
  for (const sym of sorted) {
    if (isList || !callees.has(sym.id) || (!sure && scoreOf(sym) < minScore)) continue;
    // Who can ask for more needs no first lines of everything that is called.
    if ((canChoose || isChoice) && calleeBudget <= 0) break;
    const before = usedTokens;
    send(sym, Math.max(calleeBudget, sym.tokensSig));
    calleeBudget -= usedTokens - before;
  }

  // 4. The best of the rest, as long as it matches well enough.
  const list = tokenBudget * LIST_SHARE;
  const fits = (sym: SymbolNode) => {
    const s = ranking.signals.get(sym.id)!;
    return scoreOf(sym) >= minScore && (s.words > 0 || s.links >= MIN_LINK || isFocused(sym.filePath));
  };
  const rest = sorted.slice(0, 400).filter((s) => !selectedIds.has(s.id) && fits(s));
  while (!canChoose && !isChoice && rest.length > 0 && items.length < maxSymbols && usedTokens < tokenBudget - list) {
    let at = 0;
    let top = -1;
    rest.forEach((s, i) => {
      const value = scoreOf(s) * SAME_FILE ** (fileCounts.get(s.filePath) ?? 0);
      if (value > top) [at, top] = [i, value];
    });
    const [sym] = rest.splice(at, 1);
    if ((fileCounts.get(sym.filePath) ?? 0) >= maxPerFile && !isFocused(sym.filePath)) continue;
    send(sym, Math.min(tokenBudget * PIECE_SHARE, tokenBudget - list - usedTokens));
  }

  // 5. Where else to look: one short line per file instead of code that may not matter.
  const otherPlaces = isChoice ? [] : listOtherPlaces(
    sorted.filter((s) => !selectedIds.has(s.id) && !isExcluded(s) && !items.some((it) => it.tier === 1 && contains(it, s))),
    ranking,
    scoreOf,
    tokenBudget - usedTokens,
    canChoose,
    isList
  );
  usedTokens += countTokens(formatOtherPlaces(otherPlaces, isList));

  // Baseline: raw token cost if an agent read all touched files completely
  let rawBaselineTokens = 0;
  for (const filePath of touchedFiles) {
    rawBaselineTokens += graph.files.get(filePath)?.rawTokens ?? 0;
  }
  if (rawBaselineTokens < usedTokens) {
    rawBaselineTokens = usedTokens;
  }

  const tokensSaved = Math.max(0, rawBaselineTokens - usedTokens);
  const savingsPercent =
    rawBaselineTokens > 0
      ? Number(((tokensSaved / rawBaselineTokens) * 100).toFixed(1))
      : 0;

  // Active edges among selected symbols
  const activeEdges: GraphEdge[] = graph.edges.filter(
    (e) => selectedIds.has(e.from) && selectedIds.has(e.to)
  );

  const crossFileHops = activeEdges.filter((e) => {
    const fromFile = graph.nodes.get(e.from)?.filePath;
    const toFile = graph.nodes.get(e.to)?.filePath;
    return fromFile && toFile && fromFile !== toFile;
  }).length;

  const complexityScore = computeComplexityScore(
    items.length,
    touchedFiles.size,
    crossFileHops,
    activeEdges.length
  );

  const metrics: GraphMetrics = {
    complexityScore,
    totalIndexedFiles: graph.files.size,
    totalIndexedSymbols: graph.nodes.size,
    totalEdges: graph.edges.length,
    selectedSymbols: items.length,
    crossFileHops,
    tier1Count: tierCounts[0],
    tier2Count: tierCounts[1],
    tier3Count: tierCounts[2],
    recommendedModelTier: complexityScore >= 0.55 ? "frontier" : "fast",
  };

  const formattedPacket = formatCompiledPacket(
    task,
    items,
    usedTokens,
    tokenBudget,
    rawBaselineTokens,
    savingsPercent,
    metrics,
    otherPlaces,
    isList,
    notFound
  );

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
    ...(isList ? { isList } : {}),
    ...(notFound.length > 0 ? { notFound } : {}),
    formattedPacket,
    metrics,
    activeEdges,
  };
}

/** Tokens of the fixed lines at the top of a packet, without the task text. */
const PACKET_HEADER_TOKENS = 50;

const TIER_LABELS: Record<ResolutionTier, string> = {
  1: "full",
  2: "signature",
  3: "stub",
};

type Located = { filePath: string; startLine: number; endLine: number };

function contains(outer: Located, inner: Located): boolean {
  return (
    outer.filePath === inner.filePath &&
    outer.startLine <= inner.startLine &&
    outer.endLine >= inner.endLine
  );
}

/** One-line header above a symbol in a packet. Kept short: a packet holds up to 24 of them. */
export function itemHeader(
  item: Located & { name: string; tier: ResolutionTier; isSkeleton?: boolean; isOutline?: boolean; reason?: string }
): string {
  const label = item.isSkeleton ? "skeleton" : item.isOutline ? "outline" : TIER_LABELS[item.tier];
  return `// [${label}] ${item.filePath}:${item.startLine}-${item.endLine} ${item.name}${item.reason ? ` - ${item.reason}` : ""}`;
}

/** The most useful form of a symbol that fits: all of it, its outline or skeleton, or its first line. */
function fitPiece(
  sym: SymbolNode,
  members: SymbolNode[],
  memberSent: boolean,
  limit: number
): { tier: ResolutionTier; isSkeleton?: boolean; isOutline?: boolean; tokens: number; content: string } | null {
  if (members.length > 0 && (memberSent || sym.tokensFull > SMALL_CLASS)) {
    const content = outline(sym, members);
    const tokens = countTokens(content);
    if (tokens <= limit) return { tier: 2, isOutline: true, tokens, content };
  } else if (sym.tokensFull <= limit) {
    return { tier: 1, tokens: sym.tokensFull, content: sym.body };
  } else if (sym.tokensSkeleton > 0 && sym.tokensSkeleton <= limit && sym.tokensSkeleton < sym.tokensFull) {
    return { tier: 1, isSkeleton: true, tokens: sym.tokensSkeleton, content: sym.skeleton };
  }
  if (sym.tokensSig <= limit) return { tier: 2, tokens: sym.tokensSig, content: sym.signature };
  if (sym.tokensStub <= limit) return { tier: 3, tokens: sym.tokensStub, content: sym.typeStub };
  return null;
}

/** Says in a few words why a piece was picked. */
function whyChosen(
  graph: CodeGraph,
  ranking: Ranking,
  sym: SymbolNode,
  c: { main?: SymbolNode; named: Set<string>; callees: Set<string>; items: CompiledItem[]; focused: boolean }
): string {
  const words = ranking.matched.get(sym.id) ?? [];
  const matches = words.length > 0 ? `matches ${words.slice(0, 5).join(", ")}` : "";
  if (c.named.has(sym.id)) return "named in the request";
  if (sym === c.main) return `best match${matches ? `: ${matches.slice(8)}` : ""}`;
  if (c.callees.has(sym.id)) return `called by ${c.main!.qualifiedName}`;
  const s = ranking.signals.get(sym.id)!;
  if (words.length < 2 && s.links >= MIN_LINK) {
    const sent = new Map(c.items.map((i) => [i.symbolId, i.name]));
    const to = (graph.outgoing.get(sym.id) ?? []).find((e) => e.kind !== "git_cochange" && sent.has(e.to));
    const from = (graph.incoming.get(sym.id) ?? []).find((e) => e.kind !== "git_cochange" && sent.has(e.from));
    if (from) return `${sym.kind === "variable" ? "used by" : from.kind === "references_type" ? "type used by" : "called by"} ${sent.get(from.from)}`;
    if (to) return `${to.kind === "references_type" ? "uses" : "calls"} ${sent.get(to.to)}`;
  }
  if (matches) return matches;
  if (c.focused) return "in a file the request names";
  return s.history > s.file ? "changed before by similar work" : "linked to the matches";
}

const MAX_PLACES = 10;
const NAMES_PER_PLACE = 5;

/** The best files that are not in the packet yet, or have more to look at, each with its likely functions. */
function listOtherPlaces(
  left: SymbolNode[],
  ranking: Ranking,
  scoreOf: (s: SymbolNode) => number,
  room: number,
  isLong: boolean,
  isList: boolean
): OtherPlace[] {
  const [maxFiles, maxNames] = isLong ? [LIST_FILES, LIST_NAMES] : [MAX_PLACES, NAMES_PER_PLACE];
  const byFile = new Map<string, SymbolNode[]>();
  for (const s of left) {
    const g = ranking.signals.get(s.id)!;
    if (isLong ? g.words + g.file + g.links + g.history === 0 : scoreOf(s) < 0.2 || (g.words === 0 && g.links < MIN_LINK && g.history < 0.5)) continue;
    const own = byFile.get(s.filePath);
    if (own) {
      if (own.length < maxNames) own.push(s);
    } else if (byFile.size < maxFiles) byFile.set(s.filePath, [s]);
  }
  const out: OtherPlace[] = [];
  for (const [filePath, symbols] of byFile) {
    const place = { filePath, symbols: symbols.map((s) => ({ symbolId: s.id, name: s.qualifiedName, line: s.startLine })) };
    if (countTokens(formatOtherPlaces([...out, place], isList)) > room) break;
    out.push(place);
  }
  return out;
}

export function formatOtherPlaces(places: OtherPlace[], isList = false): string {
  if (places.length === 0) return "";
  return [
    isList
      ? "\n\n// Likely places, best file first. No code was sent, because the task names none of them. Choose the ones the task is about and call compile_context again with focusSymbols, such as " +
        `["${places[0].filePath}:${places[0].symbols[0].line}"]. If none fits, search for other words.`
      : "\n\n// Not sent, but may matter too (expand_symbols gets their code):",
    // A list is about names, so a method goes without its class; its line says which one it is.
    ...places.map((p) => `// ${p.filePath}: ${p.symbols.map((s) => `${isList ? s.name.split(/\.(?=[\w$]+$)/).pop() : s.name}:${s.line}`).join(", ")}`),
  ].join("\n");
}

function computeComplexityScore(
  selectedSymbols: number,
  touchedFiles: number,
  crossFileHops: number,
  activeEdges: number
): number {
  const fileFactor = Math.min(1, touchedFiles / 8);
  const hopFactor = Math.min(1, crossFileHops / 10);
  const symbolFactor = Math.min(1, selectedSymbols / 16);
  const edgeFactor = Math.min(1, activeEdges / 15);

  const raw =
    0.35 * hopFactor +
    0.3 * fileFactor +
    0.2 * symbolFactor +
    0.15 * edgeFactor;
  return Number(Math.min(1, raw).toFixed(2));
}

function routeLine(task: string, complexity: number, codeTokens: number): string {
  const { step, tier, effort, agent } = routeStep({ task, complexity, codeTokens });
  if (tier === "none") return `${step} step, no model needed`;
  if (!agent) return `${step} step, small job, stay in the current chat`;
  return `${step} step, ${tier} model, ${effort} effort, subagent ${agent}`;
}

function formatCompiledPacket(
  task: string,
  items: CompiledItem[],
  usedTokens: number,
  tokenBudget: number,
  rawBaselineTokens: number,
  savingsPercent: number,
  metrics: GraphMetrics,
  otherPlaces: OtherPlace[],
  isList: boolean,
  notFound: string[]
): string {
  const header = [
    `# Compiled Context Packet`,
    `- Task: ${task}`,
    `- Budget: ${usedTokens}/${tokenBudget} tokens (whole files: ${rawBaselineTokens}, saved ${savingsPercent}%)`,
    // Without code there is nothing to judge the size of the job by.
    ...(isList ? [] : [`- Route: ${routeLine(task, metrics.complexityScore, rawBaselineTokens)}`]),
    ...(notFound.length > 0 ? [`- Not found: ${notFound.join(", ")}`] : []),
    ...(items.length > 0 ? ["", ""] : []),
  ].join("\n");

  return `${header}${items.map((i) => `${itemHeader(i)}\n${i.content}`).join("\n\n")}${formatOtherPlaces(otherPlaces, isList)}`;
}
