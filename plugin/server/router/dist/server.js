// packages/router/dist/server.js
import http from "node:http";
import { GRAMMAR_FILES, RepoWatcher } from "../../compiler/dist/index.js";
import { z } from "../../vendor/zod.js";
import { ADMIN_TOKEN_HEADER, callerOf, localControlAllowed, originAllowed, readAccessRules, sharedRepo } from "./access.js";
import { GitHubRepoValidationError } from "./githubRepo.js";
import { AdaptiveRouter } from "./proxy.js";
import { readAudit } from "../../mcp-server/dist/auditRun.js";
import { readRecent, readReport } from "../../mcp-server/dist/report.js";
import { readSecurity } from "../../mcp-server/dist/safebuddy/saved.js";
import { listEvidence } from "./perfEvidence.js";
import { serveWeb } from "./webFiles.js";
import { DevBuddyBridge } from "./devbuddyBridge.js";
import { DEFAULT_WORKSPACE_ID } from "./types.js";
var SERVER_VERSION = "0.1.0", MAX_BODY_BYTES = 2 * 1024 * 1024, SupportedLanguageSchema = z.enum(Object.keys(GRAMMAR_FILES)), ProviderIdSchema = z.enum([
  "gemini",
  "openai",
  "groq",
  "ollama",
  "custom"
]), WorkspacePlanSchema = z.enum(["free", "pro", "team"]), CreateWorkspaceBodySchema = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  plan: WorkspacePlanSchema.optional()
}), CreateKeyBodySchema = z.object({
  name: z.string().trim().min(1, "name is required").max(80),
  scopes: z.array(z.string().min(1)).optional()
}), CompileBodySchema = z.object({
  repoPath: z.string().optional(),
  task: z.string().min(1, "task is required"),
  tokenBudget: z.number().int().positive().max(1e5).optional(),
  focusFiles: z.array(z.string()).optional(),
  focusSymbols: z.array(z.string()).optional(),
  workspaceId: z.string().optional()
}), ExpandBodySchema = z.object({
  repoPath: z.string().optional(),
  symbolId: z.string().min(1, "symbolId is required")
}), SimulateRouteBodySchema = z.object({
  repoPath: z.string().optional(),
  task: z.string().min(1, "task is required"),
  tokenBudget: z.number().int().positive().max(1e5).optional(),
  focusFiles: z.array(z.string()).optional(),
  focusSymbols: z.array(z.string()).optional(),
  forceSyntaxFailure: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  language: SupportedLanguageSchema.optional(),
  workspaceId: z.string().optional()
}), CompareBodySchema = z.object({
  repoPath: z.string().optional(),
  task: z.string().min(1, "task is required"),
  tokenBudget: z.number().int().positive().max(1e5).optional(),
  focusFiles: z.array(z.string()).optional(),
  focusSymbols: z.array(z.string()).optional(),
  forceSyntaxFailure: z.boolean().optional(),
  dryRun: z.boolean().optional(),
  workspaceId: z.string().optional()
}), ConfigUpdateBodySchema = z.object({
  provider: ProviderIdSchema.optional(),
  baseUrl: z.string().url("baseUrl must be a valid URL").optional(),
  apiKey: z.string().optional(),
  clearApiKey: z.boolean().optional(),
  fastModel: z.string().min(1).optional(),
  frontierModel: z.string().min(1).optional()
}), GitHubLoadBodySchema = z.object({
  repoUrl: z.string().min(1, "repoUrl is required"),
  refresh: z.boolean().optional()
}), CalibrationConfigBodySchema = z.object({
  shadowSampleRate: z.number().min(0).max(1).optional(),
  autoPromoteThreshold: z.number().min(0.5).max(0.99).optional()
}), CalibrationRunBodySchema = z.object({
  repoPath: z.string().optional(),
  task: z.string().min(1, "task is required"),
  tokenBudget: z.number().int().positive().max(1e5).optional(),
  focusFiles: z.array(z.string()).optional(),
  focusSymbols: z.array(z.string()).optional(),
  language: SupportedLanguageSchema.optional(),
  workspaceId: z.string().optional(),
  dryRun: z.boolean().optional(),
  forceSyntaxFailure: z.boolean().optional()
}), ChatMessageSchema = z.object({
  role: z.enum(["system", "user", "assistant", "tool"]),
  content: z.string()
}), ChatCompletionsBodySchema = z.object({
  model: z.string().optional(),
  messages: z.array(ChatMessageSchema).min(1, "messages must contain at least one message"),
  temperature: z.number().min(0).max(2).optional(),
  max_tokens: z.number().int().positive().max(32e3).optional(),
  workspaceId: z.string().optional(),
  ctx_compile: z.object({
    repoPath: z.string().optional(),
    task: z.string().optional(),
    tokenBudget: z.number().int().positive().max(1e5).optional(),
    focusFiles: z.array(z.string()).optional(),
    focusSymbols: z.array(z.string()).optional(),
    language: SupportedLanguageSchema.optional(),
    dryRun: z.boolean().optional(),
    forceSyntaxFailure: z.boolean().optional(),
    workspaceId: z.string().optional()
  }).optional()
});
function setCorsHeaders(res, allowedOrigin) {
  res.setHeader("Vary", "Origin"), allowedOrigin && (res.setHeader("Access-Control-Allow-Origin", allowedOrigin), res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS"), res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Ctx-Api-Key, X-Ctx-Workspace-Id, X-Ctx-Admin-Token"), res.setHeader("Access-Control-Max-Age", "600"));
}
function sendJson(res, statusCode, payload) {
  let body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  }), res.end(body);
}
async function readJsonBody(req) {
  let chunks = [], totalBytes = 0;
  for await (let chunk of req) {
    let buf = typeof chunk == "string" ? Buffer.from(chunk) : chunk;
    if (totalBytes += buf.length, totalBytes > MAX_BODY_BYTES)
      throw new HttpError(413, "Request body exceeds 2MB limit");
    chunks.push(buf);
  }
  let raw = Buffer.concat(chunks).toString("utf-8").trim();
  if (!raw)
    return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "Invalid JSON request body");
  }
}
var HttpError = class extends Error {
  statusCode;
  details;
  constructor(statusCode, message, details) {
    super(message), this.statusCode = statusCode, this.details = details;
  }
};
function parseOrThrow(schema, data) {
  let parsed = schema.safeParse(data);
  if (!parsed.success)
    throw new HttpError(400, "Validation failed", parsed.error.flatten());
  return parsed.data;
}
function getSingleHeader(req, name) {
  let val = req.headers[name.toLowerCase()];
  if (typeof val == "string")
    return val.trim() || void 0;
  if (Array.isArray(val) && val.length > 0)
    return val[0]?.trim() || void 0;
}
function resolveRequestAuth(req, router) {
  let explicitKey = getSingleHeader(req, "x-ctx-api-key"), authHeader = getSingleHeader(req, "authorization"), bearerCtxKey;
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    let token = authHeader.replace(/^Bearer\s+/i, "").trim();
    token.startsWith("ctx_live_") && (bearerCtxKey = token);
  }
  let suppliedKey = explicitKey ?? bearerCtxKey;
  if (suppliedKey) {
    let verified = router.verifyApiKey(suppliedKey);
    if (!verified)
      throw new HttpError(401, "Invalid or revoked API key");
    return {
      authenticated: !0,
      workspaceId: verified.workspaceId,
      apiKeyId: verified.id
    };
  }
  return {
    authenticated: !1,
    workspaceId: getSingleHeader(req, "x-ctx-workspace-id"),
    apiKeyId: null
  };
}
function createRouterServer(options = {}) {
  let router = options.router ?? new AdaptiveRouter(options.config), startedAt = Date.now(), enableWatcher = options.enableWatcher ?? !1, watcher = null, devbuddy = options.devbuddy ?? new DevBuddyBridge(), access = readAccessRules(options.adminToken ?? process.env.CTX_ADMIN_TOKEN, options.allowedOrigins ?? process.env.CTX_ALLOWED_ORIGINS), getWatcherStatus = () => watcher ? watcher.getStatus() : {
    watching: !1,
    repoPath: router.getDefaultRepoPath(),
    lastChangedFile: null,
    lastIndexedAt: null,
    reindexCount: 0,
    lastReindexMs: 0
  }, server = http.createServer(async (req, res) => {
    setCorsHeaders(res, originAllowed(req, access) ? req.headers.origin : void 0), res.setHeader("X-Content-Type-Options", "nosniff");
    let method = req.method ?? "GET", url = new URL(req.url ?? "/", "http://localhost"), pathname = url.pathname;
    if (method === "OPTIONS") {
      res.writeHead(204), res.end();
      return;
    }
    try {
      let caller = callerOf(req, access);
      if (pathname.startsWith("/api/") || pathname.startsWith("/v1/")) {
        if (caller === "blocked")
          throw new HttpError(403, "This website may not use this server. To allow it, add its address to CTX_ALLOWED_ORIGINS.");
        if (caller === "network" && pathname !== "/v1/chat/completions")
          throw new HttpError(401, `Other computers need this server's admin token (${ADMIN_TOKEN_HEADER} header, CTX_ADMIN_TOKEN on the server).`);
      }
      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          status: "ok",
          version: SERVER_VERSION,
          uptimeMs: Date.now() - startedAt,
          // The watcher names a folder of this machine, which strangers need not know.
          ...caller === "local" || caller === "admin" ? { watcher: getWatcherStatus() } : {}
        });
        return;
      }
      if (method === "GET" && pathname === "/api/watch") {
        sendJson(res, 200, getWatcherStatus());
        return;
      }
      if (method === "GET" && pathname === "/api/workspaces") {
        sendJson(res, 200, { workspaces: router.listWorkspaces() });
        return;
      }
      if (method === "POST" && pathname === "/api/workspaces") {
        let body = parseOrThrow(CreateWorkspaceBodySchema, await readJsonBody(req)), workspace = router.createWorkspace(body);
        sendJson(res, 201, { workspace });
        return;
      }
      let wsKeysMatch = /^\/api\/workspaces\/([^/]+)\/keys$/.exec(pathname);
      if (wsKeysMatch) {
        let workspaceId = decodeURIComponent(wsKeysMatch[1]);
        if (method === "GET") {
          let keys = router.listWorkspaceKeys(workspaceId);
          if (!keys) {
            sendJson(res, 404, { error: "Workspace not found", workspaceId });
            return;
          }
          sendJson(res, 200, { keys });
          return;
        }
        if (method === "POST") {
          let body = parseOrThrow(CreateKeyBodySchema, await readJsonBody(req)), created = router.createWorkspaceKey(workspaceId, body);
          if (!created) {
            sendJson(res, 404, { error: "Workspace not found", workspaceId });
            return;
          }
          sendJson(res, 201, created);
          return;
        }
      }
      let wsKeyDeleteMatch = /^\/api\/workspaces\/([^/]+)\/keys\/([^/]+)$/.exec(pathname);
      if (wsKeyDeleteMatch && method === "DELETE") {
        let workspaceId = decodeURIComponent(wsKeyDeleteMatch[1]), keyId = decodeURIComponent(wsKeyDeleteMatch[2]);
        if (!router.revokeWorkspaceKey(workspaceId, keyId)) {
          sendJson(res, 404, {
            error: "API key not found",
            workspaceId,
            keyId
          });
          return;
        }
        sendJson(res, 200, { ok: !0, keyId });
        return;
      }
      if (method === "GET" && pathname === "/api/config") {
        sendJson(res, 200, router.getConfig());
        return;
      }
      if (method === "POST" && pathname === "/api/config") {
        let body = parseOrThrow(ConfigUpdateBodySchema, await readJsonBody(req)), updated = router.updateConfig(body);
        sendJson(res, 200, updated);
        return;
      }
      if (method === "POST" && pathname === "/api/config/test") {
        let result = await router.testProviderConnection();
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/github/load") {
        let body = parseOrThrow(GitHubLoadBodySchema, await readJsonBody(req)), result = await router.loadGitHubRepo(body.repoUrl, body.refresh ?? !1);
        sendJson(res, 200, result);
        return;
      }
      if (method === "GET" && pathname === "/api/devbuddy/status") {
        sendJson(res, 200, devbuddy.status());
        return;
      }
      if (method === "POST" && (pathname === "/api/devbuddy/start" || pathname === "/api/devbuddy/stop")) {
        if (!localControlAllowed(req)) {
          sendJson(res, 403, { error: "DevBuddy can only be started or stopped from this machine's dashboard." });
          return;
        }
        sendJson(res, 200, pathname.endsWith("/start") ? await devbuddy.start() : await devbuddy.stop());
        return;
      }
      if (method === "GET" && pathname === "/api/perf/evidence") {
        let repoPath = url.searchParams.get("repoPath")?.trim() || router.getDefaultRepoPath();
        sendJson(res, 200, await listEvidence(repoPath));
        return;
      }
      if (method === "GET" && pathname === "/api/savings") {
        if (!localControlAllowed(req)) {
          sendJson(res, 403, { error: "Savings come from your own chat history, so only this computer's dashboard can read them." });
          return;
        }
        let repoPath = url.searchParams.get("repoPath")?.trim() || router.getDefaultRepoPath(), days = Math.min(90, Math.max(1, Number(url.searchParams.get("days")) || 7)), [report, recent] = await Promise.all([readReport(repoPath, days), readRecent().catch(() => null)]);
        sendJson(res, 200, { ...report, recent });
        return;
      }
      if (method === "GET" && pathname === "/api/audit") {
        if (!localControlAllowed(req)) {
          sendJson(res, 403, { error: "The audit comes from your own chat history, so only this computer's dashboard can read it." });
          return;
        }
        let repoPath = url.searchParams.get("repoPath")?.trim() || router.getDefaultRepoPath(), days = Math.min(90, Math.max(1, Math.floor(Number(url.searchParams.get("days"))) || 30));
        sendJson(res, 200, await readAudit(repoPath, days));
        return;
      }
      if (method === "GET" && pathname === "/api/security") {
        if (!localControlAllowed(req)) {
          sendJson(res, 403, { error: "This shows open holes of your app, so only this computer's dashboard can read it." });
          return;
        }
        sendJson(res, 200, readSecurity(url.searchParams.get("repoPath")?.trim() || router.getDefaultRepoPath()));
        return;
      }
      if (method === "GET" && pathname === "/api/telemetry") {
        let auth = resolveRequestAuth(req, router), limitParam = url.searchParams.get("limit"), limit = limitParam ? Number(limitParam) : 50, queryWorkspaceId = url.searchParams.get("workspaceId")?.trim(), effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : queryWorkspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, telemetry = await router.getTelemetry(Number.isFinite(limit) && limit > 0 ? limit : 50, effectiveWorkspaceId);
        sendJson(res, 200, telemetry);
        return;
      }
      if (method === "GET" && pathname === "/api/calibration") {
        let auth = resolveRequestAuth(req, router), limitParam = url.searchParams.get("limit"), limit = limitParam ? Number(limitParam) : 30, queryWorkspaceId = url.searchParams.get("workspaceId")?.trim(), effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : queryWorkspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, calibration = router.getCalibration(effectiveWorkspaceId, Number.isFinite(limit) && limit > 0 ? limit : 30);
        sendJson(res, 200, calibration);
        return;
      }
      if (method === "POST" && pathname === "/api/calibration/config") {
        let body = parseOrThrow(CalibrationConfigBodySchema, await readJsonBody(req)), config = router.updateCalibrationConfig(body);
        sendJson(res, 200, { config });
        return;
      }
      if (method === "POST" && pathname === "/api/calibration/run") {
        let auth = resolveRequestAuth(req, router), body = parseOrThrow(CalibrationRunBodySchema, await readJsonBody(req)), effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : body.workspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, result = await router.runShadowCalibration({
          ...body,
          workspaceId: effectiveWorkspaceId
        });
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/compile") {
        resolveRequestAuth(req, router);
        let body = parseOrThrow(CompileBodySchema, await readJsonBody(req)), result = await router.compile(body);
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/expand") {
        let body = parseOrThrow(ExpandBodySchema, await readJsonBody(req)), { symbol } = await router.expandSymbol(body);
        if (!symbol) {
          sendJson(res, 404, {
            error: "Symbol not found",
            symbolId: body.symbolId
          });
          return;
        }
        sendJson(res, 200, { symbol });
        return;
      }
      if (method === "POST" && pathname === "/api/simulate-route") {
        let auth = resolveRequestAuth(req, router), body = parseOrThrow(SimulateRouteBodySchema, await readJsonBody(req)), effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : body.workspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, result = await router.simulateOrRoute({
          ...body,
          workspaceId: effectiveWorkspaceId,
          apiKeyId: auth.apiKeyId
        });
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/api/compare") {
        let auth = resolveRequestAuth(req, router), body = parseOrThrow(CompareBodySchema, await readJsonBody(req)), effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : body.workspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, result = await router.compare({
          ...body,
          workspaceId: effectiveWorkspaceId,
          apiKeyId: auth.apiKeyId
        });
        sendJson(res, 200, result);
        return;
      }
      if (method === "POST" && pathname === "/v1/chat/completions") {
        let auth = resolveRequestAuth(req, router);
        if ((router.requireApiKey || caller === "network") && !auth.authenticated)
          throw new HttpError(401, "Missing ctx_live_ API key");
        let body = parseOrThrow(ChatCompletionsBodySchema, await readJsonBody(req)), askedRepo = body.ctx_compile?.repoPath;
        if (caller === "network" && askedRepo && !sharedRepo(askedRepo, router.getDefaultRepoPath()))
          throw new HttpError(403, "A workspace key can only ask about the project this server was started for.");
        let effectiveWorkspaceId = auth.authenticated ? auth.workspaceId : body.ctx_compile?.workspaceId || body.workspaceId || auth.workspaceId || DEFAULT_WORKSPACE_ID, result = await router.handleChatCompletions(body, {
          workspaceId: effectiveWorkspaceId,
          apiKeyId: auth.apiKeyId
        });
        sendJson(res, 200, result);
        return;
      }
      if (options.webDir && method === "GET" && await serveWeb(res, options.webDir, pathname))
        return;
      sendJson(res, 404, {
        error: "Not found",
        method,
        path: pathname
      });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, {
          error: err.message,
          ...err.details ? { details: err.details } : {}
        });
        return;
      }
      if (err instanceof GitHubRepoValidationError) {
        sendJson(res, 400, { error: err.message });
        return;
      }
      let message = err instanceof Error ? err.message : "Internal server error";
      sendJson(res, 500, { error: message });
    }
  });
  return { server, router, getWatcherStatus, start: async (port = options.port ?? Number(process.env.PORT ?? 4100), host = options.host ?? process.env.HOST ?? "127.0.0.1") => {
    await new Promise((resolve, reject) => {
      server.once("error", reject), server.listen(port, host, () => {
        server.off("error", reject), resolve();
      });
    }), enableWatcher && !watcher && (watcher = new RepoWatcher(router.getDefaultCompiler(), router.getDefaultRepoPath()), watcher.start());
    let addr = server.address(), displayHost = addr.address === "0.0.0.0" || addr.address === "::" ? "localhost" : addr.address;
    return {
      port: addr.port,
      host: addr.address,
      url: `http://${displayHost}:${addr.port}`
    };
  }, stop: async () => {
    await devbuddy.stop(), watcher && (watcher.close(), watcher = null), router.close(), await new Promise((resolve, reject) => {
      server.close((err) => {
        err ? reject(err) : resolve();
      });
    });
  } };
}
export {
  createRouterServer
};
