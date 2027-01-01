// packages/router/dist/provider.js
import { DEFAULT_FAST_MODEL, DEFAULT_FRONTIER_MODEL } from "./types.js";
var PROVIDER_PRESETS = {
  gemini: {
    label: "Google Gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    fastModel: "gemini-2.5-flash",
    frontierModel: "gemini-2.5-pro",
    requiresApiKey: !0
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    fastModel: "gpt-4o-mini",
    frontierModel: "gpt-4o",
    requiresApiKey: !0
  },
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    fastModel: "llama-3.1-8b-instant",
    frontierModel: "llama-3.3-70b-versatile",
    requiresApiKey: !0
  },
  ollama: {
    label: "Local Ollama",
    baseUrl: "http://localhost:11434/v1",
    fastModel: "qwen2.5-coder:7b",
    frontierModel: "qwen2.5-coder:14b",
    requiresApiKey: !1
  },
  custom: {
    label: "Custom OpenAI-Compatible",
    baseUrl: "http://localhost:8000/v1",
    fastModel: "default-fast",
    frontierModel: "default-frontier",
    requiresApiKey: !1
  }
};
function maskApiKey(apiKey) {
  let trimmed = apiKey?.trim();
  if (!trimmed)
    return null;
  if (trimmed.length <= 6)
    return `\u2022\u2022\u2022\u2022${trimmed.slice(-2)}`;
  let prefixMatch = /^(sk-|gsk_|AIza)/.exec(trimmed), prefix = prefixMatch ? prefixMatch[1] : trimmed.slice(0, 2), suffix = trimmed.slice(-4);
  return `${prefix}\u2022\u2022\u2022\u2022${suffix}`;
}
function inferInitialProvider(baseUrl, fastModel) {
  let url = (baseUrl ?? "").toLowerCase(), model = (fastModel ?? "").toLowerCase();
  return url.includes("11434") || url.includes("ollama") ? "ollama" : url.includes("groq.com") || model.includes("llama") ? "groq" : url.includes("api.openai.com") || model.startsWith("gpt-") ? "openai" : url.includes("generativelanguage.googleapis.com") || model.includes("gemini") ? "gemini" : url ? "custom" : "gemini";
}
var RuntimeProviderConfig = class {
  provider;
  baseUrl;
  fastModel;
  frontierModel;
  /** Strictly in-memory; NEVER written to disk or telemetry. */
  apiKey;
  upstreamFastUrl;
  upstreamFrontierUrl;
  constructor(initial = {}) {
    let envFastUrl = initial.upstreamFastUrl ?? process.env.UPSTREAM_FAST_URL, envFrontierUrl = initial.upstreamFrontierUrl ?? process.env.UPSTREAM_FRONTIER_URL, envFastModel = initial.fastModel ?? process.env.FAST_MODEL, envFrontierModel = initial.frontierModel ?? process.env.FRONTIER_MODEL, envApiKey = initial.apiKey ?? process.env.OPENAI_API_KEY, inferred = inferInitialProvider(envFastUrl ?? envFrontierUrl, envFastModel), preset = PROVIDER_PRESETS[inferred];
    this.provider = inferred, this.baseUrl = (envFastUrl ?? envFrontierUrl ?? preset.baseUrl).trim(), this.fastModel = (envFastModel ?? preset.fastModel ?? DEFAULT_FAST_MODEL).trim(), this.frontierModel = (envFrontierModel ?? preset.frontierModel ?? DEFAULT_FRONTIER_MODEL).trim(), this.apiKey = envApiKey?.trim() || void 0, this.upstreamFastUrl = envFastUrl?.trim() || void 0, this.upstreamFrontierUrl = envFrontierUrl?.trim() || void 0;
  }
  getFastModel() {
    return this.fastModel;
  }
  getFrontierModel() {
    return this.frontierModel;
  }
  getBaseUrlForTier(tier) {
    return tier === "fast" && this.upstreamFastUrl ? this.upstreamFastUrl : tier === "frontier" && this.upstreamFrontierUrl ? this.upstreamFrontierUrl : this.baseUrl;
  }
  getApiKey() {
    return this.apiKey;
  }
  isLiveModeReady() {
    return this.baseUrl ? PROVIDER_PRESETS[this.provider].requiresApiKey ? !!this.apiKey : !0 : !1;
  }
  getSafeConfig() {
    return {
      provider: this.provider,
      baseUrl: this.baseUrl,
      fastModel: this.fastModel,
      frontierModel: this.frontierModel,
      hasApiKey: !!this.apiKey,
      maskedApiKey: maskApiKey(this.apiKey),
      liveModeReady: this.isLiveModeReady(),
      presets: PROVIDER_PRESETS
    };
  }
  update(patch) {
    let switchingProvider = patch.provider !== void 0 && patch.provider !== this.provider;
    if (patch.provider !== void 0) {
      this.provider = patch.provider;
      let preset = PROVIDER_PRESETS[patch.provider];
      switchingProvider && (patch.baseUrl === void 0 && (this.baseUrl = preset.baseUrl, this.upstreamFastUrl = void 0, this.upstreamFrontierUrl = void 0), patch.fastModel === void 0 && (this.fastModel = preset.fastModel), patch.frontierModel === void 0 && (this.frontierModel = preset.frontierModel));
    }
    return patch.baseUrl !== void 0 && (this.baseUrl = patch.baseUrl.trim(), this.upstreamFastUrl = void 0, this.upstreamFrontierUrl = void 0), patch.fastModel !== void 0 && patch.fastModel.trim().length > 0 && (this.fastModel = patch.fastModel.trim()), patch.frontierModel !== void 0 && patch.frontierModel.trim().length > 0 && (this.frontierModel = patch.frontierModel.trim()), patch.clearApiKey === !0 ? this.apiKey = void 0 : typeof patch.apiKey == "string" && patch.apiKey.trim().length > 0 && (this.apiKey = patch.apiKey.trim()), this.getSafeConfig();
  }
  async testConnection() {
    let start = performance.now(), preset = PROVIDER_PRESETS[this.provider], elapsed = () => Math.max(1, Math.round(performance.now() - start));
    if (!this.baseUrl)
      return {
        ok: !1,
        message: "Base URL is not configured.",
        latencyMs: elapsed()
      };
    if (preset.requiresApiKey && !this.apiKey)
      return {
        ok: !1,
        message: `API key is required for ${preset.label}.`,
        latencyMs: elapsed()
      };
    let base = this.baseUrl.replace(/\/+$/, ""), headers = {
      "Content-Type": "application/json"
    };
    this.apiKey && (headers.Authorization = `Bearer ${this.apiKey}`);
    try {
      let modelsUrl = base.endsWith("/models") ? base : `${base}/models`, modelsRes = await fetch(modelsUrl, {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(8e3)
      });
      if (modelsRes.ok)
        return {
          ok: !0,
          message: `Connected to ${preset.label} (${this.fastModel} / ${this.frontierModel})`,
          latencyMs: elapsed(),
          statusCode: modelsRes.status
        };
      if (modelsRes.status === 404 || modelsRes.status === 405) {
        let chatUrl = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`, chatRes = await fetch(chatUrl, {
          method: "POST",
          headers,
          body: JSON.stringify({
            model: this.fastModel,
            messages: [{ role: "user", content: "ping" }],
            max_tokens: 1
          }),
          signal: AbortSignal.timeout(8e3)
        });
        if (chatRes.ok)
          return {
            ok: !0,
            message: `Connected to ${preset.label} via chat completions (${this.fastModel})`,
            latencyMs: elapsed(),
            statusCode: chatRes.status
          };
        let errText2 = await chatRes.text().catch(() => chatRes.statusText);
        return {
          ok: !1,
          message: `Connection failed (HTTP ${chatRes.status}): ${errText2.slice(0, 180)}`,
          latencyMs: elapsed(),
          statusCode: chatRes.status
        };
      }
      let errText = await modelsRes.text().catch(() => modelsRes.statusText);
      return {
        ok: !1,
        message: `Connection failed (HTTP ${modelsRes.status}): ${errText.slice(0, 180)}`,
        latencyMs: elapsed(),
        statusCode: modelsRes.status
      };
    } catch (err) {
      let msg = err instanceof Error ? err.message : String(err);
      return {
        ok: !1,
        message: `Could not reach ${this.baseUrl}: ${msg}`,
        latencyMs: elapsed()
      };
    }
  }
};
export {
  PROVIDER_PRESETS,
  RuntimeProviderConfig,
  maskApiKey
};
