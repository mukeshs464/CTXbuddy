// packages/router/dist/telemetry.js
import fs from "node:fs/promises";
import path from "node:path";
import { DEFAULT_WORKSPACE_ID } from "./types.js";
var MAX_STORED_RUNS = 500;
function computeTelemetrySummary(runs) {
  let totalRequests = runs.length;
  if (totalRequests === 0)
    return {
      totalRequests: 0,
      totalRawTokens: 0,
      totalCompiledTokens: 0,
      totalTokensSaved: 0,
      avgTokenSavingsPercent: 0,
      fastRoutedCount: 0,
      frontierRoutedCount: 0,
      escalationCount: 0,
      escalationRatePercent: 0,
      estimatedRawCostUsd: 0,
      estimatedActualCostUsd: 0,
      estimatedMoneySavedUsd: 0,
      avgCompileTimeMs: 0
    };
  let totalRawTokens = 0, totalCompiledTokens = 0, totalTokensSaved = 0, fastRoutedCount = 0, frontierRoutedCount = 0, escalationCount = 0, estimatedRawCostUsd = 0, estimatedActualCostUsd = 0, estimatedMoneySavedUsd = 0, totalCompileTimeMs = 0;
  for (let run of runs)
    totalRawTokens += run.rawTokens, totalCompiledTokens += run.compiledTokens, totalTokensSaved += run.tokensSaved, run.finalTier === "fast" ? fastRoutedCount++ : frontierRoutedCount++, run.escalated && escalationCount++, estimatedRawCostUsd += run.estimatedRawCostUsd, estimatedActualCostUsd += run.estimatedActualCostUsd, estimatedMoneySavedUsd += run.estimatedMoneySavedUsd, totalCompileTimeMs += run.compileTimeMs;
  let avgTokenSavingsPercent = totalRawTokens > 0 ? Number((totalTokensSaved / totalRawTokens * 100).toFixed(1)) : 0, escalationRatePercent = Number((escalationCount / totalRequests * 100).toFixed(1)), avgCompileTimeMs = Math.round(totalCompileTimeMs / totalRequests);
  return {
    totalRequests,
    totalRawTokens,
    totalCompiledTokens,
    totalTokensSaved,
    avgTokenSavingsPercent,
    fastRoutedCount,
    frontierRoutedCount,
    escalationCount,
    escalationRatePercent,
    estimatedRawCostUsd: Number(estimatedRawCostUsd.toFixed(6)),
    estimatedActualCostUsd: Number(estimatedActualCostUsd.toFixed(6)),
    estimatedMoneySavedUsd: Number(estimatedMoneySavedUsd.toFixed(6)),
    avgCompileTimeMs
  };
}
var TelemetryStore = class {
  filePath;
  saasStore;
  runs = [];
  loaded = !1;
  writeQueue = Promise.resolve();
  constructor(filePath, saasStore) {
    this.saasStore = saasStore, filePath === null ? this.filePath = null : filePath !== void 0 ? this.filePath = path.resolve(filePath) : saasStore ? this.filePath = null : this.filePath = path.resolve(path.join(process.cwd(), ".ctx-compile", "telemetry.json"));
  }
  get path() {
    return this.filePath ?? this.saasStore?.filePath ?? ":memory:";
  }
  async load() {
    if (!this.loaded) {
      if (this.filePath)
        try {
          let raw = await fs.readFile(this.filePath, "utf-8"), parsed = JSON.parse(raw);
          Array.isArray(parsed) ? this.runs = parsed : parsed && Array.isArray(parsed.runs) ? this.runs = parsed.runs : this.runs = [];
        } catch {
          this.runs = [];
        }
      this.loaded = !0;
    }
  }
  async persistJson() {
    if (!this.filePath)
      return;
    let targetPath = this.filePath, payload = {
      version: 1,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      runs: this.runs
    }, serialized = JSON.stringify(payload, null, 2);
    this.writeQueue = this.writeQueue.catch(() => {
    }).then(async () => {
      await fs.mkdir(path.dirname(targetPath), { recursive: !0 }), await fs.writeFile(targetPath, serialized, "utf-8");
    }), await this.writeQueue;
  }
  async record(run, workspaceId = run.workspaceId ?? DEFAULT_WORKSPACE_ID, apiKeyId = run.apiKeyId ?? null) {
    let enriched = {
      ...run,
      workspaceId,
      apiKeyId
    };
    return this.saasStore && this.saasStore.recordTelemetryRun(enriched, workspaceId, apiKeyId), (this.filePath || !this.saasStore) && (await this.load(), this.runs.push(enriched), this.runs.length > MAX_STORED_RUNS && (this.runs = this.runs.slice(-MAX_STORED_RUNS)), await this.persistJson()), enriched;
  }
  async getRecentRuns(limit = 50, workspaceId) {
    if (this.saasStore)
      return this.saasStore.getRecentTelemetryRuns(limit, workspaceId);
    await this.load();
    let filtered = workspaceId ? this.runs.filter((r) => (r.workspaceId ?? DEFAULT_WORKSPACE_ID) === workspaceId) : this.runs, safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    return filtered.slice(-safeLimit).reverse();
  }
  async getSummary(workspaceId) {
    if (this.saasStore)
      return this.saasStore.getTelemetrySummary(workspaceId);
    await this.load();
    let filtered = workspaceId ? this.runs.filter((r) => (r.workspaceId ?? DEFAULT_WORKSPACE_ID) === workspaceId) : this.runs;
    return computeTelemetrySummary(filtered);
  }
  async reset(workspaceId) {
    this.saasStore && this.saasStore.resetTelemetry(workspaceId), (this.filePath || !this.saasStore) && (this.runs = workspaceId ? this.runs.filter((r) => (r.workspaceId ?? DEFAULT_WORKSPACE_ID) !== workspaceId) : [], this.loaded = !0, await this.persistJson());
  }
};
export {
  TelemetryStore,
  computeTelemetrySummary
};
