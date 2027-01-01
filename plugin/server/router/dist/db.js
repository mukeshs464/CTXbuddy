// packages/router/dist/db.js
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_WORKSPACE_ID, PLAN_TOKEN_LIMITS } from "./types.js";
function hashApiKey(secret) {
  return crypto.createHash("sha256").update(secret).digest("hex");
}
function slugify(name) {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "workspace";
}
function mapShadowCalibrationRow(row) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    runId: row.run_id ?? null,
    timestamp: row.timestamp,
    task: row.task,
    language: row.language,
    fastModel: row.fast_model,
    frontierModel: row.frontier_model,
    compiledTokens: Number(row.compiled_tokens),
    astParity: Number(row.ast_parity),
    structuralParity: Number(row.structural_parity),
    overallParity: Number(row.overall_parity),
    passedThreshold: !!row.passed_threshold,
    fastCostUsd: Number(row.fast_cost_usd),
    frontierCostUsd: Number(row.frontier_cost_usd),
    costSavingsPercent: Number(row.cost_savings_percent),
    notes: row.notes ?? ""
  };
}
function mapApiKeyRow(row) {
  let scopes = ["compile", "route"];
  try {
    let parsed = JSON.parse(row.scopes);
    Array.isArray(parsed) && (scopes = parsed.filter((s) => typeof s == "string"));
  } catch {
  }
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    keyPrefix: row.key_prefix,
    scopes,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at ?? null,
    revokedAt: row.revoked_at ?? null
  };
}
function mapWorkspaceWithStats(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    plan: row.plan,
    monthlyTokenLimit: Number(row.monthly_token_limit ?? 0),
    createdAt: row.created_at,
    totalRequests: Number(row.total_requests ?? 0),
    totalCompiledTokens: Number(row.total_compiled_tokens ?? 0),
    totalTokensSaved: Number(row.total_tokens_saved ?? 0),
    estimatedMoneySavedUsd: Number(Number(row.estimated_money_saved_usd ?? 0).toFixed(6)),
    activeKeyCount: Number(row.active_key_count ?? 0)
  };
}
var SaasStore = class {
  db;
  filePath;
  closed = !1;
  constructor(dbFilePath = ":memory:") {
    this.filePath = dbFilePath === ":memory:" ? ":memory:" : path.resolve(dbFilePath), this.filePath !== ":memory:" && fs.mkdirSync(path.dirname(this.filePath), { recursive: !0 }), this.db = new DatabaseSync(this.filePath), this.filePath !== ":memory:" && this.db.exec("PRAGMA journal_mode = WAL;"), this.db.exec("PRAGMA foreign_keys = ON;"), this.initSchema(), this.seedDefaultWorkspace();
  }
  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT NOT NULL UNIQUE,
        plan TEXT NOT NULL,
        monthly_token_limit INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        name TEXT NOT NULL,
        key_prefix TEXT NOT NULL,
        key_hash TEXT NOT NULL UNIQUE,
        scopes TEXT NOT NULL,
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at TEXT,
        FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_api_keys_ws
        ON api_keys (workspace_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS telemetry_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        api_key_id TEXT,
        timestamp TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        raw_tokens INTEGER,
        compiled_tokens INTEGER,
        tokens_saved INTEGER,
        estimated_raw_cost_usd REAL,
        estimated_actual_cost_usd REAL,
        estimated_money_saved_usd REAL,
        escalated INTEGER,
        final_tier TEXT,
        compile_time_ms INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_telemetry_ws_ts
        ON telemetry_runs (workspace_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS shadow_calibrations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL,
        run_id TEXT,
        timestamp TEXT NOT NULL,
        task TEXT NOT NULL,
        language TEXT NOT NULL,
        fast_model TEXT NOT NULL,
        frontier_model TEXT NOT NULL,
        compiled_tokens INTEGER NOT NULL,
        ast_parity REAL NOT NULL,
        structural_parity REAL NOT NULL,
        overall_parity REAL NOT NULL,
        passed_threshold INTEGER NOT NULL,
        fast_cost_usd REAL NOT NULL,
        frontier_cost_usd REAL NOT NULL,
        cost_savings_percent REAL NOT NULL,
        notes TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_shadow_cal_ws_ts
        ON shadow_calibrations (workspace_id, timestamp DESC);
    `);
  }
  seedDefaultWorkspace() {
    this.db.prepare(`INSERT OR IGNORE INTO workspaces (id, name, slug, plan, monthly_token_limit, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`).run(DEFAULT_WORKSPACE_ID, "Personal Workspace", "personal", "pro", PLAN_TOKEN_LIMITS.pro, (/* @__PURE__ */ new Date()).toISOString());
  }
  listWorkspaces() {
    return this.db.prepare(`SELECT
           w.id,
           w.name,
           w.slug,
           w.plan,
           w.monthly_token_limit,
           w.created_at,
           COALESCE(t.total_requests, 0) AS total_requests,
           COALESCE(t.total_compiled_tokens, 0) AS total_compiled_tokens,
           COALESCE(t.total_tokens_saved, 0) AS total_tokens_saved,
           COALESCE(t.estimated_money_saved_usd, 0) AS estimated_money_saved_usd,
           COALESCE(k.active_key_count, 0) AS active_key_count
         FROM workspaces w
         LEFT JOIN (
           SELECT
             workspace_id,
             COUNT(*) AS total_requests,
             SUM(COALESCE(compiled_tokens, 0)) AS total_compiled_tokens,
             SUM(COALESCE(tokens_saved, 0)) AS total_tokens_saved,
             SUM(COALESCE(estimated_money_saved_usd, 0)) AS estimated_money_saved_usd
           FROM telemetry_runs
           GROUP BY workspace_id
         ) t ON t.workspace_id = w.id
         LEFT JOIN (
           SELECT
             workspace_id,
             COUNT(*) AS active_key_count
           FROM api_keys
           WHERE revoked_at IS NULL
           GROUP BY workspace_id
         ) k ON k.workspace_id = w.id
         ORDER BY CASE WHEN w.id = ? THEN 0 ELSE 1 END, w.created_at ASC`).all(DEFAULT_WORKSPACE_ID).map(mapWorkspaceWithStats);
  }
  getWorkspace(id) {
    let row = this.db.prepare(`SELECT id, name, slug, plan, monthly_token_limit, created_at
         FROM workspaces WHERE id = ?`).get(id);
    return row ? {
      id: row.id,
      name: row.name,
      slug: row.slug,
      plan: row.plan,
      monthlyTokenLimit: Number(row.monthly_token_limit),
      createdAt: row.created_at
    } : null;
  }
  createWorkspace(input) {
    let name = input.name.trim(), plan = input.plan ?? "pro", monthlyTokenLimit = PLAN_TOKEN_LIMITS[plan], id = `ws_${crypto.randomUUID().slice(0, 10)}`, createdAt = (/* @__PURE__ */ new Date()).toISOString(), baseSlug = slugify(name), slug = baseSlug, suffix = 2, checkSlug = this.db.prepare("SELECT 1 FROM workspaces WHERE slug = ?");
    for (; checkSlug.get(slug); )
      slug = `${baseSlug}-${suffix++}`;
    return this.db.prepare(`INSERT INTO workspaces (id, name, slug, plan, monthly_token_limit, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`).run(id, name, slug, plan, monthlyTokenLimit, createdAt), {
      id,
      name,
      slug,
      plan,
      monthlyTokenLimit,
      createdAt,
      totalRequests: 0,
      totalCompiledTokens: 0,
      totalTokensSaved: 0,
      estimatedMoneySavedUsd: 0,
      activeKeyCount: 0
    };
  }
  listKeys(workspaceId) {
    return this.getWorkspace(workspaceId) ? this.db.prepare(`SELECT id, workspace_id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
         FROM api_keys
         WHERE workspace_id = ?
         ORDER BY created_at DESC`).all(workspaceId).map(mapApiKeyRow) : null;
  }
  createKey(workspaceId, input) {
    if (!this.getWorkspace(workspaceId))
      return null;
    let id = `key_${crypto.randomUUID().slice(0, 10)}`, secret = `ctx_live_${crypto.randomBytes(24).toString("hex")}`, keyPrefix = secret.slice(0, 13), keyHash = hashApiKey(secret), scopes = input.scopes && input.scopes.length > 0 ? Array.from(new Set(input.scopes)) : ["compile", "route"], createdAt = (/* @__PURE__ */ new Date()).toISOString(), name = input.name.trim();
    return this.db.prepare(`INSERT INTO api_keys (id, workspace_id, name, key_prefix, key_hash, scopes, created_at, last_used_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)`).run(id, workspaceId, name, keyPrefix, keyHash, JSON.stringify(scopes), createdAt), {
      key: {
        id,
        workspaceId,
        name,
        keyPrefix,
        scopes,
        createdAt,
        lastUsedAt: null,
        revokedAt: null
      },
      secret
    };
  }
  revokeKey(workspaceId, keyId) {
    let now = (/* @__PURE__ */ new Date()).toISOString(), result = this.db.prepare(`UPDATE api_keys
         SET revoked_at = COALESCE(revoked_at, ?)
         WHERE id = ? AND workspace_id = ?`).run(now, keyId, workspaceId);
    return Number(result.changes ?? 0) > 0;
  }
  verifyApiKey(secret) {
    if (!secret || !secret.startsWith("ctx_live_"))
      return null;
    let keyHash = hashApiKey(secret), row = this.db.prepare(`SELECT id, workspace_id, name, key_prefix, scopes, created_at, last_used_at, revoked_at
         FROM api_keys
         WHERE key_hash = ? AND revoked_at IS NULL`).get(keyHash);
    if (!row)
      return null;
    let now = (/* @__PURE__ */ new Date()).toISOString();
    return this.db.prepare("UPDATE api_keys SET last_used_at = ? WHERE id = ?").run(now, row.id), mapApiKeyRow({ ...row, last_used_at: now });
  }
  recordTelemetryRun(run, workspaceId = DEFAULT_WORKSPACE_ID, apiKeyId = null) {
    let effectiveWorkspaceId = workspaceId || DEFAULT_WORKSPACE_ID, enriched = {
      ...run,
      workspaceId: effectiveWorkspaceId,
      apiKeyId
    };
    return this.db.prepare(`INSERT OR REPLACE INTO telemetry_runs (
           id, workspace_id, api_key_id, timestamp, payload_json,
           raw_tokens, compiled_tokens, tokens_saved,
           estimated_raw_cost_usd, estimated_actual_cost_usd, estimated_money_saved_usd,
           escalated, final_tier, compile_time_ms
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(enriched.id, effectiveWorkspaceId, apiKeyId, enriched.timestamp, JSON.stringify(enriched), enriched.rawTokens, enriched.compiledTokens, enriched.tokensSaved, enriched.estimatedRawCostUsd, enriched.estimatedActualCostUsd, enriched.estimatedMoneySavedUsd, enriched.escalated ? 1 : 0, enriched.finalTier, enriched.compileTimeMs), enriched;
  }
  getRecentTelemetryRuns(limit = 50, workspaceId) {
    let safeLimit = Math.max(1, Math.min(500, Math.floor(limit))), rows = workspaceId ? this.db.prepare(`SELECT payload_json
             FROM telemetry_runs
             WHERE workspace_id = ?
             ORDER BY timestamp DESC, rowid DESC
             LIMIT ?`).all(workspaceId, safeLimit) : this.db.prepare(`SELECT payload_json
             FROM telemetry_runs
             ORDER BY timestamp DESC, rowid DESC
             LIMIT ?`).all(safeLimit), out = [];
    for (let row of rows)
      try {
        out.push(JSON.parse(row.payload_json));
      } catch {
      }
    return out;
  }
  getTelemetrySummary(workspaceId) {
    let sql = `
      SELECT
        COUNT(*) AS total_requests,
        COALESCE(SUM(raw_tokens), 0) AS total_raw_tokens,
        COALESCE(SUM(compiled_tokens), 0) AS total_compiled_tokens,
        COALESCE(SUM(tokens_saved), 0) AS total_tokens_saved,
        COALESCE(SUM(CASE WHEN final_tier = 'fast' THEN 1 ELSE 0 END), 0) AS fast_routed_count,
        COALESCE(SUM(CASE WHEN final_tier = 'frontier' THEN 1 ELSE 0 END), 0) AS frontier_routed_count,
        COALESCE(SUM(CASE WHEN escalated = 1 THEN 1 ELSE 0 END), 0) AS escalation_count,
        COALESCE(SUM(estimated_raw_cost_usd), 0) AS estimated_raw_cost_usd,
        COALESCE(SUM(estimated_actual_cost_usd), 0) AS estimated_actual_cost_usd,
        COALESCE(SUM(estimated_money_saved_usd), 0) AS estimated_money_saved_usd,
        COALESCE(SUM(compile_time_ms), 0) AS total_compile_time_ms
      FROM telemetry_runs
      ${workspaceId ? "WHERE workspace_id = ?" : ""}
    `, row = workspaceId ? this.db.prepare(sql).get(workspaceId) : this.db.prepare(sql).get(), totalRequests = Number(row.total_requests ?? 0);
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
    let totalRawTokens = Number(row.total_raw_tokens ?? 0), totalCompiledTokens = Number(row.total_compiled_tokens ?? 0), totalTokensSaved = Number(row.total_tokens_saved ?? 0), escalationCount = Number(row.escalation_count ?? 0);
    return {
      totalRequests,
      totalRawTokens,
      totalCompiledTokens,
      totalTokensSaved,
      avgTokenSavingsPercent: totalRawTokens > 0 ? Number((totalTokensSaved / totalRawTokens * 100).toFixed(1)) : 0,
      fastRoutedCount: Number(row.fast_routed_count ?? 0),
      frontierRoutedCount: Number(row.frontier_routed_count ?? 0),
      escalationCount,
      escalationRatePercent: Number((escalationCount / totalRequests * 100).toFixed(1)),
      estimatedRawCostUsd: Number(Number(row.estimated_raw_cost_usd ?? 0).toFixed(6)),
      estimatedActualCostUsd: Number(Number(row.estimated_actual_cost_usd ?? 0).toFixed(6)),
      estimatedMoneySavedUsd: Number(Number(row.estimated_money_saved_usd ?? 0).toFixed(6)),
      avgCompileTimeMs: Math.round(Number(row.total_compile_time_ms ?? 0) / totalRequests)
    };
  }
  resetTelemetry(workspaceId) {
    workspaceId ? this.db.prepare("DELETE FROM telemetry_runs WHERE workspace_id = ?").run(workspaceId) : this.db.exec("DELETE FROM telemetry_runs;");
  }
  insertShadowCalibration(record) {
    let workspaceId = record.workspaceId || DEFAULT_WORKSPACE_ID, saved = { ...record, workspaceId };
    return this.db.prepare(`INSERT OR REPLACE INTO shadow_calibrations (
           id, workspace_id, run_id, timestamp, task, language,
           fast_model, frontier_model, compiled_tokens,
           ast_parity, structural_parity, overall_parity, passed_threshold,
           fast_cost_usd, frontier_cost_usd, cost_savings_percent, notes
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(saved.id, saved.workspaceId, saved.runId, saved.timestamp, saved.task, saved.language, saved.fastModel, saved.frontierModel, saved.compiledTokens, saved.astParity, saved.structuralParity, saved.overallParity, saved.passedThreshold ? 1 : 0, saved.fastCostUsd, saved.frontierCostUsd, saved.costSavingsPercent, saved.notes), saved;
  }
  getShadowCalibrations(workspaceId = DEFAULT_WORKSPACE_ID, limit = 30) {
    let safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
    return this.db.prepare(`SELECT
           id, workspace_id, run_id, timestamp, task, language,
           fast_model, frontier_model, compiled_tokens,
           ast_parity, structural_parity, overall_parity, passed_threshold,
           fast_cost_usd, frontier_cost_usd, cost_savings_percent, notes
         FROM shadow_calibrations
         WHERE workspace_id = ?
         ORDER BY timestamp DESC, rowid DESC
         LIMIT ?`).all(workspaceId || DEFAULT_WORKSPACE_ID, safeLimit).map(mapShadowCalibrationRow);
  }
  getShadowCalibrationSummary(workspaceId = DEFAULT_WORKSPACE_ID, autoPromoteThreshold = 0.9) {
    let row = this.db.prepare(`SELECT
           COUNT(*) AS total_calibrations,
           COALESCE(AVG(overall_parity), 0) AS avg_overall_parity,
           COALESCE(SUM(CASE WHEN overall_parity >= ? THEN 1 ELSE 0 END), 0) AS passed_threshold_count,
           COALESCE(AVG(cost_savings_percent), 0) AS avg_cost_savings_percent
         FROM shadow_calibrations
         WHERE workspace_id = ?`).get(autoPromoteThreshold, workspaceId || DEFAULT_WORKSPACE_ID), totalCalibrations = Number(row.total_calibrations ?? 0);
    if (totalCalibrations === 0)
      return {
        totalCalibrations: 0,
        avgParityPercent: 0,
        passedThresholdCount: 0,
        passRatePercent: 0,
        avgCostSavingsPercent: 0,
        autoPromoteReady: !1,
        verifiedBadgeText: "No calibrations yet \u2014 run a shadow calibration to verify Fast-tier parity"
      };
    let avgParityPercent = Number((Number(row.avg_overall_parity ?? 0) * 100).toFixed(1)), passedThresholdCount = Number(row.passed_threshold_count ?? 0), passRatePercent = Number((passedThresholdCount / totalCalibrations * 100).toFixed(1)), avgCostSavingsPercent = Number(Number(row.avg_cost_savings_percent ?? 0).toFixed(1)), thresholdPercent = Number((autoPromoteThreshold * 100).toFixed(1)), autoPromoteReady = avgParityPercent >= thresholdPercent && passRatePercent >= 80, sampleWord = totalCalibrations === 1 ? "sample" : "samples", verifiedBadgeText = `${avgParityPercent.toFixed(1)}% Parity at ${avgCostSavingsPercent.toFixed(1)}% Lower Cost (${totalCalibrations} ${sampleWord})`;
    return {
      totalCalibrations,
      avgParityPercent,
      passedThresholdCount,
      passRatePercent,
      avgCostSavingsPercent,
      autoPromoteReady,
      verifiedBadgeText
    };
  }
  close() {
    this.closed || (this.closed = !0, this.db.close());
  }
};
export {
  SaasStore,
  hashApiKey
};
