import type { CodeGraph } from "./graph.js";
import type {
  CompiledItem,
  CompileResult,
  GraphEdge,
  GraphMetrics,
  ResolutionTier,
  SymbolNode,
} from "./types.js";

export const DEFAULT_MIN_RELEVANCE_SCORE = 0.12;
export const DEFAULT_MAX_SYMBOLS = 24;
export const DEFAULT_MAX_PER_FILE = 4;

export interface PackOptions {
  task: string;
  tokenBudget: number;
  seeds: Map<string, number>;
  ranks: Map<string, number>;
  compileTimeMs: number;
  minRelevanceScore?: number;
  maxSymbols?: number;
  maxPerFile?: number;
  focusFiles?: string[];
}

export function packContext(
  graph: CodeGraph,
  options: PackOptions
): CompileResult {
  const { task, tokenBudget, seeds, ranks, compileTimeMs } = options;
  const minRelevanceScore =
    options.minRelevanceScore ?? DEFAULT_MIN_RELEVANCE_SCORE;
  const maxSymbols = options.maxSymbols ?? DEFAULT_MAX_SYMBOLS;
  const maxPerFile = options.maxPerFile ?? DEFAULT_MAX_PER_FILE;
  const focusFileSet = new Set(
    (options.focusFiles ?? []).map((f) => f.replace(/\\/g, "/").toLowerCase())
  );
  const neighborFloor = Math.min(minRelevanceScore, 0.08);

  // Normalize raw PageRank and direct seed scores, then blend so direct
  // task/focus matches are prioritized over high-degree utility hubs.
  let maxRawRank = 0;
  let maxRawSeed = 0;
  for (const sym of graph.nodes.values()) {
    const r = ranks.get(sym.id) ?? 0;
    const s = seeds.get(sym.id) ?? 0;
    if (r > maxRawRank) maxRawRank = r;
    if (s > maxRawSeed) maxRawSeed = s;
  }

  const blendedScores = new Map<string, number>();
  let maxBlended = 0;
  for (const sym of graph.nodes.values()) {
    const normR = maxRawRank > 0 ? (ranks.get(sym.id) ?? 0) / maxRawRank : 0;
    const normS = maxRawSeed > 0 ? (seeds.get(sym.id) ?? 0) / maxRawSeed : 0;
    const combined = maxRawSeed > 0 ? 0.45 * normR + 0.55 * normS : normR;
    blendedScores.set(sym.id, combined);
    if (combined > maxBlended) maxBlended = combined;
  }

  // Sort all symbols by blended relevance score descending
  const sorted = Array.from(graph.nodes.values()).sort((a, b) => {
    const ra = blendedScores.get(a.id) ?? 0;
    const rb = blendedScores.get(b.id) ?? 0;
    return rb - ra;
  });

  // Identify 1-hop neighbors and cross-stack HTTP endpoint links of top seeds
  const topSeedIds = new Set(
    Array.from(seeds.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id]) => id)
  );

  const oneHopFromSeed = new Set<string>();
  const endpointLinkedFromSeed = new Set<string>();
  for (const seedId of topSeedIds) {
    for (const e of graph.outgoing.get(seedId) ?? []) {
      oneHopFromSeed.add(e.to);
      if (e.kind === "calls_endpoint") endpointLinkedFromSeed.add(e.to);
    }
    for (const e of graph.incoming.get(seedId) ?? []) {
      oneHopFromSeed.add(e.from);
      if (e.kind === "calls_endpoint") endpointLinkedFromSeed.add(e.from);
    }
  }

  const items: CompiledItem[] = [];
  const selectedIds = new Set<string>();
  const touchedFiles = new Set<string>();
  const fileCounts = new Map<string, number>();
  let usedTokens = 0;
  let tier1Count = 0;
  let tier2Count = 0;
  let tier3Count = 0;

  for (let i = 0; i < sorted.length; i++) {
    if (items.length >= maxSymbols) break;

    const sym = sorted[i];
    const rawScore = blendedScores.get(sym.id) ?? 0;
    if (rawScore <= 0 && items.length >= 3) break;

    const normScore =
      maxBlended > 0 ? Number((rawScore / maxBlended).toFixed(3)) : 0;
    const reason = buildReason(
      sym,
      topSeedIds,
      oneHopFromSeed,
      endpointLinkedFromSeed
    );

    const isFocusedFile = Array.from(focusFileSet).some(
      (ff) =>
        sym.filePath.toLowerCase() === ff ||
        sym.filePath.toLowerCase().endsWith(`/${ff}`)
    );

    // Per-file diversity cap so one service file cannot flood 19/24 slots
    const currentFileCount = fileCounts.get(sym.filePath) ?? 0;
    if (!isFocusedFile && items.length >= 3 && currentFileCount >= maxPerFile) {
      continue;
    }

    if (items.length >= 3) {
      if (normScore < neighborFloor) break;
      const isDirectOrLinked =
        reason === "direct-seed-match" ||
        reason === "1-hop-dependency" ||
        reason === "cross-stack-endpoint";
      if (!isDirectOrLinked && normScore < minRelevanceScore) {
        continue;
      }
    }

    const desiredTier = chooseDesiredTier(sym, i, topSeedIds, normScore);
    const chosen = fitWithinBudget(
      sym,
      desiredTier,
      tokenBudget - usedTokens
    );

    if (!chosen) continue;

    items.push({
      symbolId: sym.id,
      name: sym.qualifiedName,
      kind: sym.kind,
      filePath: sym.filePath,
      startLine: sym.startLine,
      endLine: sym.endLine,
      tier: chosen.tier,
      ...(chosen.isSkeleton ? { isSkeleton: true } : {}),
      score: normScore,
      tokens: chosen.tokens,
      reason,
      content: chosen.content,
    });

    selectedIds.add(sym.id);
    touchedFiles.add(sym.filePath);
    fileCounts.set(sym.filePath, currentFileCount + 1);
    usedTokens += chosen.tokens;

    if (chosen.tier === 1) tier1Count++;
    else if (chosen.tier === 2) tier2Count++;
    else tier3Count++;

    if (usedTokens >= tokenBudget * 0.98) break;
  }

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
    tier1Count,
    tier2Count,
    tier3Count,
    recommendedModelTier: complexityScore >= 0.55 ? "frontier" : "fast",
  };

  const formattedPacket = formatCompiledPacket(
    task,
    items,
    usedTokens,
    tokenBudget,
    rawBaselineTokens,
    savingsPercent,
    metrics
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
    formattedPacket,
    metrics,
    activeEdges,
  };
}

function chooseDesiredTier(
  sym: SymbolNode,
  rankIndex: number,
  topSeedIds: Set<string>,
  normScore: number
): ResolutionTier {
  if (
    sym.kind === "interface" ||
    sym.kind === "type" ||
    sym.kind === "enum"
  ) {
    return rankIndex < 4 && normScore >= 0.65 ? 1 : 3;
  }
  if (topSeedIds.has(sym.id) || (rankIndex < 4 && normScore >= 0.45)) {
    return 1;
  }
  if (normScore >= 0.15 || rankIndex < 12) {
    return 2;
  }
  return 3;
}

function fitWithinBudget(
  sym: SymbolNode,
  desiredTier: ResolutionTier,
  remainingBudget: number
): { tier: ResolutionTier; isSkeleton?: boolean; tokens: number; content: string } | null {
  if (desiredTier === 1) {
    if (sym.tokensFull <= remainingBudget) {
      return { tier: 1, tokens: sym.tokensFull, content: sym.body };
    }
    if (
      sym.tokensSkeleton > 0 &&
      sym.tokensSkeleton <= remainingBudget &&
      sym.tokensSkeleton < sym.tokensFull
    ) {
      return {
        tier: 1,
        isSkeleton: true,
        tokens: sym.tokensSkeleton,
        content: sym.skeleton,
      };
    }
    if (sym.tokensSig <= remainingBudget) {
      return { tier: 2, tokens: sym.tokensSig, content: sym.signature };
    }
    if (sym.tokensStub <= remainingBudget) {
      return { tier: 3, tokens: sym.tokensStub, content: sym.typeStub };
    }
    return null;
  }

  if (desiredTier === 2) {
    if (sym.tokensSig <= remainingBudget) {
      return { tier: 2, tokens: sym.tokensSig, content: sym.signature };
    }
    if (sym.tokensStub <= remainingBudget) {
      return { tier: 3, tokens: sym.tokensStub, content: sym.typeStub };
    }
    return null;
  }

  if (sym.tokensStub <= remainingBudget) {
    return { tier: 3, tokens: sym.tokensStub, content: sym.typeStub };
  }
  return null;
}

function buildReason(
  sym: SymbolNode,
  topSeedIds: Set<string>,
  oneHopFromSeed: Set<string>,
  endpointLinkedFromSeed: Set<string>
): string {
  if (topSeedIds.has(sym.id)) return "direct-seed-match";
  if (endpointLinkedFromSeed.has(sym.id)) return "cross-stack-endpoint";
  if (oneHopFromSeed.has(sym.id)) return "1-hop-dependency";
  if (sym.kind === "interface" || sym.kind === "type" || sym.kind === "enum") {
    return "referenced-type";
  }
  return "pagerank-neighbor";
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

function formatCompiledPacket(
  task: string,
  items: CompiledItem[],
  usedTokens: number,
  tokenBudget: number,
  rawBaselineTokens: number,
  savingsPercent: number,
  metrics: GraphMetrics
): string {
  const header = [
    `# Compiled Context Packet`,
    `- Task: ${task}`,
    `- Budget: ${usedTokens} / ${tokenBudget} tokens (raw baseline: ${rawBaselineTokens} tokens, saved ${savingsPercent}%)`,
    `- Resolution: Tier1(Full)=${metrics.tier1Count}, Tier2(Sig)=${metrics.tier2Count}, Tier3(Stub)=${metrics.tier3Count}`,
    `- Complexity: ${metrics.complexityScore} -> recommended model: ${metrics.recommendedModelTier}`,
    "",
  ].join("\n");

  const blocks = items.map((item) => {
    const tierLabel =
      item.tier === 1
        ? item.isSkeleton
          ? "LEVEL 1 - Smart Skeleton"
          : "LEVEL 1 - Full Body"
        : item.tier === 2
          ? "LEVEL 2 - Signature"
          : "LEVEL 3 - Type Stub";
    return [
      `// [${tierLabel}] ${item.filePath}:${item.startLine}-${item.endLine} | ${item.name} (score: ${item.score}, ${item.reason}, ${item.tokens} tok)`,
      item.content,
    ].join("\n");
  });

  return `${header}${blocks.join("\n\n")}`;
}
