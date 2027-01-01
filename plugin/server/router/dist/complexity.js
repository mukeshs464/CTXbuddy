// packages/router/dist/complexity.js
import { routeStep } from "../../compiler/dist/index.js";
import { DEFAULT_COMPLEXITY_THRESHOLD, DEFAULT_FAST_MODEL, DEFAULT_FRONTIER_MODEL, getModelPricing } from "./types.js";
var HIGH_COMPLEXITY_KEYWORDS = [
  { pattern: /\brefactor(?:ing)?\b/i, label: "refactor" },
  { pattern: /\barchitect(?:ure|ural)?\b/i, label: "architecture" },
  { pattern: /\bmigrat(?:e|ion)\b/i, label: "migration" },
  { pattern: /\bredesign\b/i, label: "redesign" },
  { pattern: /\brewrite\b/i, label: "rewrite" },
  { pattern: /\bmulti[- ]?file\b/i, label: "multi-file" },
  { pattern: /\bcross[- ]?file\b/i, label: "cross-file" },
  { pattern: /\bdistributed\b/i, label: "distributed" },
  { pattern: /\bconcurren(?:cy|t)\b/i, label: "concurrency" },
  { pattern: /\brace condition\b/i, label: "race condition" },
  { pattern: /\bsecurity audit\b/i, label: "security audit" },
  { pattern: /\bbreaking change\b/i, label: "breaking change" },
  { pattern: /\bend[- ]?to[- ]?end\b/i, label: "end-to-end" }
], LOCALIZED_KEYWORDS = /\b(typo|rename|docstring|comment|format|explain|what does|add guard|log|minor fix|small fix)\b/i;
function estimateTokenCostUsd(inputTokens, outputTokens, model, tier) {
  let pricing = getModelPricing(model, tier), inputCost = Math.max(0, inputTokens) / 1e6 * pricing.inputPer1M, outputCost = Math.max(0, outputTokens) / 1e6 * pricing.outputPer1M;
  return Number((inputCost + outputCost).toFixed(6));
}
function scoreAndRoute(compileResult, promptText, options = {}) {
  let fastModel = options.fastModel ?? DEFAULT_FAST_MODEL, frontierModel = options.frontierModel ?? DEFAULT_FRONTIER_MODEL, threshold = options.complexityThreshold ?? DEFAULT_COMPLEXITY_THRESHOLD, estimatedOutputTokens = options.estimatedOutputTokens ?? 600, { metrics } = compileResult, reasons = [], adjustedScore = metrics.complexityScore;
  reasons.push(`Base AST graph complexity score: ${metrics.complexityScore.toFixed(2)} (${metrics.selectedSymbols} selected symbols across ${metrics.totalIndexedFiles} indexed files)`), metrics.crossFileHops >= 6 ? (adjustedScore += 0.12, reasons.push(`High cross-file dependency span (${metrics.crossFileHops} cross-file hops -> +0.12 complexity)`)) : metrics.crossFileHops >= 3 ? (adjustedScore += 0.04, reasons.push(`Moderate cross-file coupling (${metrics.crossFileHops} cross-file hops -> +0.04 complexity)`)) : reasons.push(`Low cross-file coupling (${metrics.crossFileHops} cross-file hops)`), metrics.tier1Count >= 6 ? (adjustedScore += 0.1, reasons.push(`Broad core edit surface (${metrics.tier1Count} Tier-1 full-body symbols -> +0.10 complexity)`)) : reasons.push(`Focused edit surface (${metrics.tier1Count} Tier-1 full-body, ${metrics.tier2Count} Tier-2 sig, ${metrics.tier3Count} Tier-3 stub)`);
  let matchedKeywords = HIGH_COMPLEXITY_KEYWORDS.filter((k) => k.pattern.test(promptText)).map((k) => k.label);
  if (matchedKeywords.length > 0) {
    let keywordBoost = matchedKeywords.length >= 2 ? 0.28 : 0.2;
    adjustedScore += keywordBoost, reasons.push(`Prompt indicates high-complexity scope (${matchedKeywords.join(", ")} -> +${keywordBoost.toFixed(2)} complexity)`);
  } else LOCALIZED_KEYWORDS.test(promptText) && metrics.crossFileHops <= 3 && (adjustedScore = Math.max(0, adjustedScore - 0.08), reasons.push("Localized task phrasing detected (-0.08 complexity adjustment)"));
  (promptText.length > 600 || /(?:^|\n)\s*(?:1\.|[-*])\s+[\s\S]+\n\s*(?:2\.|[-*])\s+/m.test(promptText)) && (adjustedScore += 0.08, reasons.push("Multi-step / detailed specification (+0.08 complexity)"));
  let complexityScore = Number(Math.min(1, Math.max(0, adjustedScore)).toFixed(2)), selectedTier = complexityScore >= threshold ? "frontier" : "fast", selectedModel = selectedTier === "frontier" ? frontierModel : fastModel;
  selectedTier === "frontier" ? reasons.push(`Composite score ${complexityScore.toFixed(2)} >= ${threshold.toFixed(2)} threshold -> routing directly to Frontier (${selectedModel})`) : reasons.push(`Composite score ${complexityScore.toFixed(2)} < ${threshold.toFixed(2)} threshold -> routing to Fast tier (${selectedModel}) with Tree-sitter syntax gate`);
  let stepRoute = routeStep({ task: promptText, complexity: complexityScore }), effort = stepRoute.effort ?? "low";
  reasons.push(`${stepRoute.step} step -> ${effort} effort (${stepRoute.reason})`);
  let estimatedCostRawUsd = estimateTokenCostUsd(compileResult.rawBaselineTokens, estimatedOutputTokens, frontierModel, "frontier"), estimatedCostCompiledUsd = estimateTokenCostUsd(compileResult.usedTokens, estimatedOutputTokens, selectedModel, selectedTier), estimatedSavingsPercent = estimatedCostRawUsd > 0 ? Number(Math.max(0, (estimatedCostRawUsd - estimatedCostCompiledUsd) / estimatedCostRawUsd * 100).toFixed(1)) : 0;
  return {
    selectedTier,
    selectedModel,
    step: stepRoute.step,
    effort,
    complexityScore,
    reasons,
    estimatedCostRawUsd,
    estimatedCostCompiledUsd,
    estimatedSavingsPercent
  };
}
export {
  estimateTokenCostUsd,
  scoreAndRoute
};
