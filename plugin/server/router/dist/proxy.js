// packages/router/dist/proxy.js
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { ContextCompiler, countTokens, detectLanguage } from "../../compiler/dist/index.js";
import { estimateTokenCostUsd, scoreAndRoute } from "./complexity.js";
import { SaasStore } from "./db.js";
import { loadGitHubRepo as cloneGitHubRepo } from "./githubRepo.js";
import { RuntimeProviderConfig } from "./provider.js";
import { scoreShadowParity } from "./shadowCalibration.js";
import { SyntaxGate } from "./syntaxGate.js";
import { TelemetryStore } from "./telemetry.js";
import { DEFAULT_COMPLEXITY_THRESHOLD, DEFAULT_WORKSPACE_ID } from "./types.js";
var MAX_RAW_BASELINE_CHARS = 48e3, AdaptiveRouter = class {
  defaultRepoPath;
  complexityThreshold;
  defaultTokenBudget;
  estimatedOutputTokens;
  compilers = /* @__PURE__ */ new Map();
  syntaxGate = new SyntaxGate();
  providerConfig;
  db;
  telemetry;
  requireApiKey;
  shadowSampleRate;
  autoPromoteThreshold;
  closed = !1;
  constructor(config = {}) {
    this.defaultRepoPath = path.resolve(config.defaultRepoPath ?? process.env.CTX_COMPILE_REPO ?? process.cwd()), this.providerConfig = new RuntimeProviderConfig(config), this.complexityThreshold = config.complexityThreshold ?? DEFAULT_COMPLEXITY_THRESHOLD, this.defaultTokenBudget = config.defaultTokenBudget ?? 4e3, this.estimatedOutputTokens = config.estimatedOutputTokens ?? 600, this.requireApiKey = config.requireApiKey ?? process.env.REQUIRE_API_KEY === "1", this.shadowSampleRate = clampNumber(config.shadowSampleRate ?? 0.1, 0, 1), this.autoPromoteThreshold = clampNumber(config.autoPromoteThreshold ?? 0.9, 0.5, 0.99);
    let resolvedDbPath = config.dbFilePath ?? process.env.CTX_DB_PATH ?? (config.telemetryFilePath ? ":memory:" : path.join(this.defaultRepoPath, ".ctx-compile", "saas.sqlite"));
    this.db = new SaasStore(resolvedDbPath), this.telemetry = new TelemetryStore(config.telemetryFilePath ?? null, this.db);
  }
  listWorkspaces() {
    return this.db.listWorkspaces();
  }
  createWorkspace(input) {
    return this.db.createWorkspace(input);
  }
  listWorkspaceKeys(workspaceId) {
    return this.db.listKeys(workspaceId);
  }
  createWorkspaceKey(workspaceId, input) {
    return this.db.createKey(workspaceId, input);
  }
  revokeWorkspaceKey(workspaceId, keyId) {
    return this.db.revokeKey(workspaceId, keyId);
  }
  verifyApiKey(secret) {
    return this.db.verifyApiKey(secret);
  }
  getCalibrationConfig() {
    return {
      shadowSampleRate: this.shadowSampleRate,
      autoPromoteThreshold: this.autoPromoteThreshold
    };
  }
  updateCalibrationConfig(patch) {
    return typeof patch.shadowSampleRate == "number" && (this.shadowSampleRate = clampNumber(patch.shadowSampleRate, 0, 1)), typeof patch.autoPromoteThreshold == "number" && (this.autoPromoteThreshold = clampNumber(patch.autoPromoteThreshold, 0.5, 0.99)), this.getCalibrationConfig();
  }
  getCalibration(workspaceId = DEFAULT_WORKSPACE_ID, limit = 30) {
    let effectiveWs = workspaceId || DEFAULT_WORKSPACE_ID, config = this.getCalibrationConfig(), summary = this.db.getShadowCalibrationSummary(effectiveWs, config.autoPromoteThreshold), recentCalibrations = this.db.getShadowCalibrations(effectiveWs, limit);
    return {
      workspaceId: effectiveWs,
      config,
      summary,
      recentCalibrations
    };
  }
  async runShadowCalibration(params) {
    let absRepo = this.resolveRepoPath(params.repoPath), workspaceId = params.workspaceId || DEFAULT_WORKSPACE_ID, fastModel = this.providerConfig.getFastModel(), frontierModel = this.providerConfig.getFrontierModel(), { compile } = await this.compile({
      repoPath: absRepo,
      task: params.task,
      tokenBudget: params.tokenBudget,
      focusFiles: params.focusFiles,
      focusSymbols: params.focusSymbols
    }), language = params.language ?? inferPrimaryLanguage(compile), [fastCall, frontierCall] = await Promise.all([
      this.executeTier({
        tier: "fast",
        model: fastModel,
        task: params.task,
        compile,
        language,
        dryRun: params.dryRun,
        forceSyntaxFailure: !!params.forceSyntaxFailure
      }),
      this.executeTier({
        tier: "frontier",
        model: frontierModel,
        task: params.task,
        compile,
        language,
        dryRun: params.dryRun,
        forceSyntaxFailure: !1
      })
    ]), calibration = await this.scoreAndPersistShadowCalibration({
      workspaceId,
      runId: null,
      task: params.task,
      language,
      fastModel,
      frontierModel,
      compiledTokens: compile.usedTokens,
      fastOutput: fastCall.content,
      fastOutputTokens: fastCall.outputTokens,
      frontierOutput: frontierCall.content,
      frontierOutputTokens: frontierCall.outputTokens
    }), summary = this.db.getShadowCalibrationSummary(workspaceId, this.autoPromoteThreshold);
    return { calibration, summary };
  }
  async scoreAndPersistShadowCalibration(opts) {
    let parity = await scoreShadowParity(opts.fastOutput, opts.frontierOutput, opts.language, this.syntaxGate, this.autoPromoteThreshold), fastCostUsd = estimateTokenCostUsd(opts.compiledTokens, opts.fastOutputTokens, opts.fastModel, "fast"), frontierCostUsd = estimateTokenCostUsd(opts.compiledTokens, opts.frontierOutputTokens, opts.frontierModel, "frontier"), costSavingsPercent = frontierCostUsd > 0 ? Number(Math.max(0, (frontierCostUsd - fastCostUsd) / frontierCostUsd * 100).toFixed(1)) : 0, record = {
      id: `cal_${crypto.randomUUID().slice(0, 12)}`,
      workspaceId: opts.workspaceId,
      runId: opts.runId,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      task: opts.task,
      language: opts.language,
      fastModel: opts.fastModel,
      frontierModel: opts.frontierModel,
      compiledTokens: opts.compiledTokens,
      astParity: parity.astParity,
      structuralParity: parity.structuralParity,
      overallParity: parity.overallParity,
      passedThreshold: parity.passedThreshold,
      fastCostUsd,
      frontierCostUsd,
      costSavingsPercent,
      notes: parity.notes
    };
    return this.closed || this.db.insertShadowCalibration(record), record;
  }
  close() {
    this.closed = !0, this.db.close();
  }
  getConfig() {
    return this.providerConfig.getSafeConfig();
  }
  getDefaultRepoPath() {
    return this.defaultRepoPath;
  }
  getDefaultCompiler() {
    return this.getCompiler(this.defaultRepoPath);
  }
  updateConfig(patch) {
    return this.providerConfig.update(patch);
  }
  async testProviderConnection() {
    return this.providerConfig.testConnection();
  }
  async loadGitHubRepo(repoUrl, refresh = !1) {
    let cloned = await cloneGitHubRepo(repoUrl, refresh), compiler = this.getCompiler(cloned.localPath);
    await compiler.indexRepo(cloned.localPath, refresh);
    let graph = await compiler.getGraphSnapshot(cloned.localPath), probe = await compiler.compile(cloned.localPath, {
      task: "repository overview and entry points",
      tokenBudget: 1e3
    }), uniqueFiles = Array.from(new Set(graph.nodes.map((n) => n.filePath))).sort();
    return {
      repoUrl: cloned.repoUrl,
      owner: cloned.owner,
      repo: cloned.repo,
      localPath: cloned.localPath,
      cached: cloned.cached,
      cloneTimeMs: cloned.cloneTimeMs,
      indexedFiles: probe.metrics.totalIndexedFiles,
      indexedSymbols: probe.metrics.totalIndexedSymbols,
      totalEdges: probe.metrics.totalEdges,
      sampleFiles: uniqueFiles.slice(0, 12)
    };
  }
  resolveRepoPath(repoPath) {
    return path.resolve(repoPath?.trim() || this.defaultRepoPath);
  }
  getCompiler(absRepoPath) {
    let compiler = this.compilers.get(absRepoPath);
    return compiler || (compiler = new ContextCompiler(), this.compilers.set(absRepoPath, compiler)), compiler;
  }
  async compile(params) {
    let absRepo = this.resolveRepoPath(params.repoPath), compiler = this.getCompiler(absRepo), compileResult = await compiler.compile(absRepo, {
      task: params.task,
      tokenBudget: params.tokenBudget ?? this.defaultTokenBudget,
      focusFiles: params.focusFiles,
      focusSymbols: params.focusSymbols
    }), graph = await compiler.getGraphSnapshot(absRepo), routingDecision = scoreAndRoute(compileResult, params.task, {
      fastModel: this.providerConfig.getFastModel(),
      frontierModel: this.providerConfig.getFrontierModel(),
      complexityThreshold: this.complexityThreshold,
      estimatedOutputTokens: this.estimatedOutputTokens
    });
    return {
      compile: compileResult,
      graph,
      routingDecision
    };
  }
  async expandSymbol(params) {
    let absRepo = this.resolveRepoPath(params.repoPath);
    return { symbol: await this.getCompiler(absRepo).expandSymbol(absRepo, params.symbolId) };
  }
  async getTelemetry(limit = 50, workspaceId = DEFAULT_WORKSPACE_ID) {
    let effectiveWs = workspaceId || DEFAULT_WORKSPACE_ID, [summary, recentRuns] = await Promise.all([
      this.telemetry.getSummary(effectiveWs),
      this.telemetry.getRecentRuns(limit, effectiveWs)
    ]);
    return { summary, recentRuns };
  }
  async simulateOrRoute(params) {
    let totalStart = performance.now(), absRepo = this.resolveRepoPath(params.repoPath), fastModel = this.providerConfig.getFastModel(), frontierModel = this.providerConfig.getFrontierModel(), { compile, graph, routingDecision } = await this.compile({
      repoPath: absRepo,
      task: params.task,
      tokenBudget: params.tokenBudget,
      focusFiles: params.focusFiles,
      focusSymbols: params.focusSymbols
    }), initialTier = routingDecision.selectedTier, initialModel = routingDecision.selectedModel;
    params.forceSyntaxFailure && initialTier === "frontier" && (initialTier = "fast", initialModel = fastModel, routingDecision.reasons.push(`Fault injection active: probing Fast tier (${fastModel}) first to demonstrate Tree-sitter syntax gate escalation`));
    let language = params.language ?? inferPrimaryLanguage(compile), initialCall = await this.executeTier({
      tier: initialTier,
      model: initialModel,
      task: params.task,
      compile,
      language,
      dryRun: params.dryRun,
      forceSyntaxFailure: !!(params.forceSyntaxFailure && initialTier === "fast"),
      messages: params.messages,
      temperature: params.temperature,
      maxTokens: params.maxTokens,
      effort: routingDecision.effort
    }), syntaxGate = await this.syntaxGate.verify(initialCall.content, language), finalTier = initialTier, finalModel = initialModel, finalOutput = initialCall.content, finalOutputTokens = initialCall.outputTokens, finalSyntaxGate = syntaxGate, escalated = !1, escalationReason = null, fastOutputPreview = initialTier === "fast" ? initialCall.content.slice(0, 600) : null, mode = initialCall.mode, actualCostUsd = estimateTokenCostUsd(compile.usedTokens, initialCall.outputTokens, initialModel, initialTier);
    if (initialTier === "fast" && !syntaxGate.passed) {
      escalated = !0, escalationReason = `Tree-sitter syntax gate failed on ${initialModel}: ${syntaxGate.errors.join("; ")}`, finalTier = "frontier", finalModel = frontierModel;
      let escalationCall = await this.executeTier({
        tier: "frontier",
        model: frontierModel,
        task: params.task,
        compile,
        language,
        dryRun: params.dryRun,
        forceSyntaxFailure: !1,
        messages: params.messages,
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        effort: "high",
        priorFailureErrors: syntaxGate.errors
      });
      finalOutput = escalationCall.content, finalOutputTokens = escalationCall.outputTokens, mode = escalationCall.mode, finalSyntaxGate = await this.syntaxGate.verify(finalOutput, language);
      let frontierCost = estimateTokenCostUsd(compile.usedTokens, escalationCall.outputTokens, frontierModel, "frontier");
      actualCostUsd = Number((actualCostUsd + frontierCost).toFixed(6));
    }
    let latencyMs = Math.max(1, Math.round(performance.now() - totalStart)), estimatedRawCostUsd = estimateTokenCostUsd(compile.rawBaselineTokens, finalOutputTokens, frontierModel, "frontier"), estimatedMoneySavedUsd = Number(Math.max(0, estimatedRawCostUsd - actualCostUsd).toFixed(6)), workspaceId = params.workspaceId || DEFAULT_WORKSPACE_ID, apiKeyId = params.apiKeyId ?? null, run = {
      id: `run_${crypto.randomUUID().slice(0, 12)}`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString(),
      workspaceId,
      apiKeyId,
      task: params.task,
      repoPath: absRepo,
      rawTokens: compile.rawBaselineTokens,
      compiledTokens: compile.usedTokens,
      tokensSaved: compile.tokensSaved,
      savingsPercent: compile.savingsPercent,
      outputTokens: finalOutputTokens,
      complexityScore: routingDecision.complexityScore,
      initialTier,
      finalTier,
      initialModel,
      finalModel,
      escalated,
      escalationReason,
      syntaxGatePassed: finalSyntaxGate.passed,
      compileTimeMs: compile.compileTimeMs,
      latencyMs,
      estimatedRawCostUsd,
      estimatedActualCostUsd: actualCostUsd,
      estimatedMoneySavedUsd,
      mode
    };
    if (await this.telemetry.record(run, workspaceId, apiKeyId), initialTier === "fast" && !escalated && syntaxGate.passed && this.shadowSampleRate > 0 && Math.random() < this.shadowSampleRate) {
      let runPassiveShadow = async () => {
        if (this.closed)
          return;
        let frontierCall = await this.executeTier({
          tier: "frontier",
          model: frontierModel,
          task: params.task,
          compile,
          language,
          dryRun: params.dryRun,
          forceSyntaxFailure: !1,
          messages: params.messages,
          temperature: params.temperature,
          maxTokens: params.maxTokens
        });
        this.closed || await this.scoreAndPersistShadowCalibration({
          workspaceId,
          runId: run.id,
          task: params.task,
          language,
          fastModel: initialModel,
          frontierModel,
          compiledTokens: compile.usedTokens,
          fastOutput: initialCall.content,
          fastOutputTokens: initialCall.outputTokens,
          frontierOutput: frontierCall.content,
          frontierOutputTokens: frontierCall.outputTokens
        });
      };
      mode === "simulation" ? await runPassiveShadow().catch(() => {
      }) : runPassiveShadow().catch(() => {
      });
    }
    return {
      compile,
      graph,
      routingDecision,
      execution: {
        initialTier,
        finalTier,
        initialModel,
        finalModel,
        escalated,
        escalationReason,
        syntaxGate,
        finalSyntaxGate,
        fastOutputPreview,
        finalOutput,
        latencyMs,
        run
      }
    };
  }
  async compare(params) {
    let absRepo = this.resolveRepoPath(params.repoPath), frontierModel = this.providerConfig.getFrontierModel(), compiledRes = await this.simulateOrRoute({
      repoPath: absRepo,
      task: params.task,
      tokenBudget: params.tokenBudget,
      focusFiles: params.focusFiles,
      focusSymbols: params.focusSymbols,
      forceSyntaxFailure: params.forceSyntaxFailure,
      dryRun: params.dryRun,
      workspaceId: params.workspaceId,
      apiKeyId: params.apiKeyId
    }), touchedFiles = Array.from(new Set(compiledRes.compile.items.map((item) => item.filePath)));
    if (touchedFiles.length === 0) {
      for (let node of compiledRes.graph.nodes)
        if (touchedFiles.includes(node.filePath) || touchedFiles.push(node.filePath), touchedFiles.length >= 5)
          break;
    }
    let rawSections = [], totalRawChars = 0, filesRead = 0;
    for (let relPath of touchedFiles) {
      let fullPath = path.resolve(absRepo, relPath);
      if (fullPath.startsWith(absRepo))
        try {
          let text = await fs.readFile(fullPath, "utf-8");
          if (filesRead++, totalRawChars < MAX_RAW_BASELINE_CHARS) {
            let remaining = MAX_RAW_BASELINE_CHARS - totalRawChars, clipped = text.slice(0, remaining);
            rawSections.push(`// FILE: ${relPath}
${clipped}`), totalRawChars += clipped.length;
          }
        } catch {
        }
    }
    let rawContextBundle = rawSections.join(`

`), baselineInputTokens = compiledRes.compile.rawBaselineTokens > 0 ? compiledRes.compile.rawBaselineTokens : Math.max(compiledRes.compile.usedTokens, countTokens(rawContextBundle)), canCallLiveBaseline = !params.dryRun && this.providerConfig.isLiveModeReady(), baselineOutput, baselineOutputTokens, baselineLatencyMs, baselineMode;
    if (canCallLiveBaseline) {
      let baseStart = performance.now(), upstreamUrl = this.providerConfig.getBaseUrlForTier("frontier"), liveCall = await this.callUpstreamRaw({
        upstreamUrl,
        model: frontierModel,
        systemPrompt: [
          "You are an expert software engineer. Use the full raw repository files below to solve the user's task.",
          "",
          rawContextBundle || "(No source files read)"
        ].join(`
`),
        userPrompt: params.task
      });
      baselineLatencyMs = Math.max(1, Math.round(performance.now() - baseStart)), baselineOutput = liveCall.content, baselineOutputTokens = liveCall.outputTokens, baselineMode = "live";
    } else {
      let language = inferPrimaryLanguage(compiledRes.compile);
      baselineOutput = generateSimulatedBaselineOutput({
        model: frontierModel,
        task: params.task,
        touchedFiles,
        rawTokens: baselineInputTokens,
        language
      }), baselineOutputTokens = countTokens(baselineOutput), baselineLatencyMs = Math.max(50, Math.round(baselineInputTokens * 0.14 + baselineOutputTokens * 2.2)), baselineMode = "simulation";
    }
    let mode = baselineMode === "live" && compiledRes.execution.run.mode === "live" ? "live" : "simulation", compiledInputTokens = compiledRes.compile.usedTokens, compiledOutputTokens = compiledRes.execution.run.outputTokens, compiledLatencyMs = mode === "live" ? compiledRes.execution.latencyMs : Math.max(20, compiledRes.compile.compileTimeMs + Math.round(compiledInputTokens * (compiledRes.execution.finalTier === "fast" ? 0.04 : 0.12) + compiledOutputTokens * (compiledRes.execution.finalTier === "fast" ? 0.8 : 2) + (compiledRes.execution.escalated ? 120 : 0))), baselineCostUsd = estimateTokenCostUsd(baselineInputTokens, baselineOutputTokens, frontierModel, "frontier"), compiledCostUsd = compiledRes.execution.run.estimatedActualCostUsd, tokensSaved = Math.max(0, baselineInputTokens - compiledInputTokens), tokenSavingsPercent = baselineInputTokens > 0 ? Number((tokensSaved / baselineInputTokens * 100).toFixed(1)) : 0, costSavedUsd = Number(Math.max(0, baselineCostUsd - compiledCostUsd).toFixed(6)), costSavingsPercent = baselineCostUsd > 0 ? Number(Math.max(0, (baselineCostUsd - compiledCostUsd) / baselineCostUsd * 100).toFixed(1)) : 0, speedupRatio = compiledLatencyMs > 0 ? Number((baselineLatencyMs / compiledLatencyMs).toFixed(2)) : 1;
    return {
      task: params.task,
      repoPath: absRepo,
      mode,
      baseline: {
        model: frontierModel,
        tier: "frontier",
        inputTokens: baselineInputTokens,
        outputTokens: baselineOutputTokens,
        latencyMs: baselineLatencyMs,
        estimatedCostUsd: baselineCostUsd,
        filesRead,
        output: baselineOutput
      },
      compiled: {
        model: compiledRes.execution.finalModel,
        initialTier: compiledRes.execution.initialTier,
        finalTier: compiledRes.execution.finalTier,
        escalated: compiledRes.execution.escalated,
        escalationReason: compiledRes.execution.escalationReason,
        inputTokens: compiledInputTokens,
        outputTokens: compiledOutputTokens,
        compileTimeMs: compiledRes.compile.compileTimeMs,
        latencyMs: compiledLatencyMs,
        estimatedCostUsd: compiledCostUsd,
        syntaxGatePassed: compiledRes.execution.finalSyntaxGate?.passed ?? compiledRes.execution.syntaxGate.passed,
        symbolsSelected: compiledRes.compile.items.length,
        output: compiledRes.execution.finalOutput
      },
      delta: {
        tokensSaved,
        tokenSavingsPercent,
        costSavedUsd,
        costSavingsPercent,
        speedupRatio
      },
      compile: compiledRes.compile,
      routingDecision: compiledRes.routingDecision
    };
  }
  async handleChatCompletions(request, authContext) {
    let ext = request.ctx_compile ?? {}, inferredTask = ext.task?.trim() || [...request.messages].reverse().find((m) => m.role === "user")?.content?.trim() || request.messages[request.messages.length - 1]?.content?.trim() || "Analyze repository context", result = await this.simulateOrRoute({
      repoPath: ext.repoPath,
      task: inferredTask,
      tokenBudget: ext.tokenBudget,
      focusFiles: ext.focusFiles,
      focusSymbols: ext.focusSymbols,
      language: ext.language,
      dryRun: ext.dryRun,
      forceSyntaxFailure: ext.forceSyntaxFailure,
      messages: request.messages,
      temperature: request.temperature,
      maxTokens: request.max_tokens,
      workspaceId: authContext?.workspaceId ?? ext.workspaceId,
      apiKeyId: authContext?.apiKeyId ?? null
    }), promptTokens = result.compile.usedTokens, completionTokens = result.execution.run.outputTokens, { finalOutput, run, ...executionMeta } = result.execution;
    return {
      id: `chatcmpl-${result.execution.run.id}`,
      object: "chat.completion",
      created: Math.floor(Date.now() / 1e3),
      model: result.execution.finalModel,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: finalOutput
          },
          finish_reason: "stop"
        }
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens
      },
      x_ctx_compile: {
        compile: result.compile,
        routingDecision: result.routingDecision,
        execution: executionMeta,
        run
      }
    };
  }
  async executeTier(opts) {
    let upstreamUrl = this.providerConfig.getBaseUrlForTier(opts.tier);
    if (!opts.dryRun && !opts.forceSyntaxFailure && this.providerConfig.isLiveModeReady() && !!upstreamUrl && upstreamUrl)
      return this.callUpstream({
        upstreamUrl,
        model: opts.model,
        task: opts.task,
        compile: opts.compile,
        messages: opts.messages,
        temperature: opts.temperature,
        maxTokens: opts.maxTokens,
        effort: opts.effort,
        priorFailureErrors: opts.priorFailureErrors
      });
    let content = generateSimulatedOutput({
      tier: opts.tier,
      model: opts.model,
      task: opts.task,
      compile: opts.compile,
      language: opts.language,
      forceSyntaxFailure: opts.forceSyntaxFailure,
      priorFailureErrors: opts.priorFailureErrors
    });
    return {
      content,
      outputTokens: countTokens(content),
      mode: "simulation"
    };
  }
  async callUpstream(opts) {
    let contextSystemMessage = [
      "You are an expert software engineer. Use the compiled AST context packet below to produce syntactically valid, production-ready code.",
      "",
      opts.compile.formattedPacket,
      ...opts.priorFailureErrors?.length ? [
        "",
        "Previous fast-tier attempt failed Tree-sitter syntax verification with:",
        ...opts.priorFailureErrors.map((e) => `- ${e}`),
        "Return strictly valid, complete code without syntax errors."
      ] : []
    ].join(`
`), outgoingMessages = opts.messages?.length ? [{ role: "system", content: contextSystemMessage }, ...opts.messages] : [
      { role: "system", content: contextSystemMessage },
      { role: "user", content: opts.task }
    ];
    return this.callUpstreamMessages({
      upstreamUrl: opts.upstreamUrl,
      model: opts.model,
      messages: outgoingMessages,
      temperature: opts.temperature,
      maxTokens: opts.maxTokens,
      effort: opts.effort
    });
  }
  async callUpstreamRaw(opts) {
    return this.callUpstreamMessages({
      upstreamUrl: opts.upstreamUrl,
      model: opts.model,
      messages: [
        { role: "system", content: opts.systemPrompt },
        { role: "user", content: opts.userPrompt }
      ],
      temperature: opts.temperature,
      maxTokens: opts.maxTokens
    });
  }
  async callUpstreamMessages(opts) {
    let effort = acceptsEffort(opts.model) ? opts.effort : void 0, endpoint = opts.upstreamUrl.endsWith("/chat/completions") ? opts.upstreamUrl : `${opts.upstreamUrl.replace(/\/+$/, "")}/chat/completions`, headers = {
      "Content-Type": "application/json"
    }, apiKey = this.providerConfig.getApiKey();
    apiKey && (headers.Authorization = `Bearer ${apiKey}`);
    let response = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: opts.model,
        messages: opts.messages,
        temperature: opts.temperature ?? 0.2,
        max_tokens: opts.maxTokens ?? (effort ? EFFORT_MAX_TOKENS[effort] : 1024),
        ...effort ? { reasoning_effort: effort } : {}
      }),
      signal: AbortSignal.timeout(45e3)
    });
    if (!response.ok) {
      let errorText = await response.text().catch(() => response.statusText);
      throw new Error(`Upstream LLM call failed (${response.status}): ${errorText.slice(0, 300)}`);
    }
    let data = await response.json(), content = data.choices?.[0]?.message?.content ?? "", outputTokens = data.usage?.completion_tokens ?? countTokens(content);
    return {
      content,
      outputTokens,
      mode: "live"
    };
  }
};
function acceptsEffort(model) {
  return /^(?:models\/)?gemini-(?:2\.5|[3-9])/.test(model);
}
var EFFORT_MAX_TOKENS = {
  low: 4096,
  medium: 12288,
  high: 32768
};
function inferPrimaryLanguage(compile) {
  let counts = /* @__PURE__ */ new Map();
  for (let item of compile.items) {
    let lang = detectLanguage(item.filePath) ?? "typescript";
    counts.set(lang, (counts.get(lang) ?? 0) + 1);
  }
  let best = "typescript", bestCount = -1;
  for (let [lang, count] of counts.entries())
    count > bestCount && (best = lang, bestCount = count);
  return best;
}
function generateSimulatedBaselineOutput(opts) {
  let fileList = opts.touchedFiles.slice(0, 4).map((f) => `\`${f}\``).join(", ") || "`src/index.ts`";
  return opts.language === "python" ? [
    `[Simulated Baseline ${opts.model} \u2014 Raw Full-File Frontier Call]`,
    `Read ${opts.touchedFiles.length} full source file(s) (${fileList}, ${opts.rawTokens} raw input tokens) to address "${opts.task}".`,
    "",
    "```python",
    "def baseline_solution(files: list[str]) -> dict[str, object]:",
    '    """Uncompiled full-file frontier approach."""',
    '    return {"mode": "baseline-frontier", "files_read": len(files)}',
    "```"
  ].join(`
`) : [
    `[Simulated Baseline ${opts.model} \u2014 Raw Full-File Frontier Call]`,
    `Read ${opts.touchedFiles.length} full source file(s) (${fileList}, ${opts.rawTokens} raw input tokens) directly into the Frontier model without AST compilation or complexity routing.`,
    "",
    "```typescript",
    "export interface BaselineResult {",
    '  mode: "baseline-frontier";',
    "  filesRead: number;",
    "  rawInputTokens: number;",
    "}",
    "",
    "export function executeBaselineTask(files: string[]): BaselineResult {",
    "  return {",
    '    mode: "baseline-frontier",',
    "    filesRead: files.length,",
    `    rawInputTokens: ${opts.rawTokens},`,
    "  };",
    "}",
    "```"
  ].join(`
`);
}
function generateSimulatedOutput(opts) {
  let topSymbols = opts.compile.items.slice(0, 3), primary = topSymbols[0], symbolSummary = topSymbols.length > 0 ? topSymbols.map((s) => `\`${s.name}\` (${s.filePath}:${s.startLine}, Tier ${s.tier})`).join(", ") : "`ContextCompiler`";
  if (opts.tier === "fast" && opts.forceSyntaxFailure) {
    let safeName2 = sanitizeIdent(primary?.name ?? "executeCompiledTask");
    return [
      `[Simulated ${opts.model} \u2014 Fast Tier Draft]`,
      `Attempting localized update for "${opts.task}" referencing ${symbolSummary}:`,
      "",
      "```typescript",
      `export function patch_${safeName2}(input: { budget: number; items: string[] } {`,
      "  const filtered = input.items.filter((sym) => ;",
      "  if (filtered.length > 0 {",
      "    return { ok: true, count: filtered.length, symbols: filtered };",
      "  return { ok: false, count: 0 };",
      "```"
    ].join(`
`);
  }
  if (opts.language === "python") {
    let safeName2 = sanitizeIdent(primary?.name ?? "apply_context_patch");
    return [
      `[Simulated ${opts.model} \u2014 ${opts.tier === "frontier" ? "Frontier" : "Fast"} Tier]`,
      `Compiled context references ${symbolSummary} (${opts.compile.usedTokens} tokens, ${opts.compile.savingsPercent}% reduction).`,
      ...opts.priorFailureErrors?.length ? [
        `Recovered after Tree-sitter syntax gate escalation (${opts.priorFailureErrors.length} error(s) resolved).`
      ] : [],
      "",
      "```python",
      `def handle_${safeName2}(symbols: list[str], token_budget: int = ${opts.compile.tokenBudget}) -> dict[str, object]:`,
      '    """Implements task using compiled AST context."""',
      "    selected = [s for s in symbols if s]",
      "    return {",
      '        "status": "ok",',
      `        "tier": "${opts.tier}",`,
      '        "token_budget": token_budget,',
      '        "selected_count": len(selected),',
      "    }",
      "```"
    ].join(`
`);
  }
  let safeName = sanitizeIdent(primary?.name ?? "applyContextUpdate"), isEscalated = !!opts.priorFailureErrors?.length;
  return opts.tier === "frontier" ? [
    `[Simulated ${opts.model} \u2014 Frontier Tier${isEscalated ? " (Auto-Escalated Recovery)" : ""}]`,
    `Synthesized full cross-file solution for "${opts.task}" using compiled context (${symbolSummary}; ${opts.compile.usedTokens}/${opts.compile.rawBaselineTokens} tokens, ${opts.compile.savingsPercent}% saved).`,
    ...isEscalated ? [
      "Resolved Tree-sitter syntax verification errors from Fast tier with strictly typed, complete implementation."
    ] : [],
    "",
    "```typescript",
    "export interface CompiledExecutionInput {",
    "  task: string;",
    "  tokenBudget: number;",
    "  symbols: ReadonlyArray<string>;",
    "}",
    "",
    "export interface CompiledExecutionResult {",
    "  ok: boolean;",
    '  tier: "frontier";',
    "  matchedSymbols: string[];",
    "  tokenBudget: number;",
    "}",
    "",
    `export function resolve_${safeName}(`,
    "  input: CompiledExecutionInput",
    "): CompiledExecutionResult {",
    "  const matchedSymbols = input.symbols.filter((sym) => sym.trim().length > 0);",
    "  return {",
    "    ok: matchedSymbols.length > 0,",
    '    tier: "frontier",',
    "    matchedSymbols,",
    "    tokenBudget: Math.max(256, input.tokenBudget),",
    "  };",
    "}",
    "```"
  ].join(`
`) : [
    `[Simulated ${opts.model} \u2014 Fast Tier]`,
    `Completed localized task "${opts.task}" using compiled context (${symbolSummary}; ${opts.compile.usedTokens} tokens, ${opts.compile.savingsPercent}% saved).`,
    "",
    "```typescript",
    "export interface CompiledExecutionInput {",
    "  task: string;",
    "  tokenBudget: number;",
    "  symbols: ReadonlyArray<string>;",
    "}",
    "",
    `export function resolve_${safeName}(input: CompiledExecutionInput): {`,
    "  ok: boolean;",
    '  tier: "fast";',
    "  matchedSymbols: string[];",
    "  tokenBudget: number;",
    "} {",
    "  const matchedSymbols = input.symbols.filter((sym) => sym.trim().length > 0);",
    "  return {",
    "    ok: matchedSymbols.length > 0,",
    '    tier: "fast",',
    "    matchedSymbols,",
    "    tokenBudget: Math.max(256, input.tokenBudget),",
    "  };",
    "}",
    "```"
  ].join(`
`);
}
function clampNumber(value, min, max) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
}
function sanitizeIdent(raw) {
  let cleaned = raw.replace(/[^a-zA-Z0-9_]/g, "_").replace(/^_+/, "");
  return cleaned ? /^[0-9]/.test(cleaned) ? `fn_${cleaned}` : cleaned : "taskHandler";
}
export {
  AdaptiveRouter
};
