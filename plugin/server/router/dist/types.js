// packages/router/dist/types.js
var DEFAULT_FAST_MODEL = "gemini-2.5-flash", DEFAULT_FRONTIER_MODEL = "gemini-2.5-pro", DEFAULT_COMPLEXITY_THRESHOLD = 0.55, DEFAULT_WORKSPACE_ID = "ws_default", PLAN_TOKEN_LIMITS = {
  free: 5e5,
  pro: 5e6,
  team: 25e6
}, MODEL_PRICING = {
  "gemini-2.5-flash": {
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    label: "Gemini 2.5 Flash (Fast)"
  },
  "gemini-2.5-pro": {
    inputPer1M: 2.5,
    outputPer1M: 10,
    label: "Gemini 2.5 Pro (Frontier)"
  },
  "gpt-4o-mini": {
    inputPer1M: 0.15,
    outputPer1M: 0.6,
    label: "GPT-4o Mini (Fast)"
  },
  "gpt-4o": {
    inputPer1M: 2.5,
    outputPer1M: 10,
    label: "GPT-4o (Frontier)"
  },
  "claude-3-5-haiku": {
    inputPer1M: 0.8,
    outputPer1M: 4,
    label: "Claude 3.5 Haiku (Fast)"
  },
  "claude-3-7-sonnet": {
    inputPer1M: 3,
    outputPer1M: 15,
    label: "Claude 3.7 Sonnet (Frontier)"
  },
  "llama-3.1-8b-instant": {
    inputPer1M: 0.05,
    outputPer1M: 0.08,
    label: "Llama 3.1 8B Instant (Fast)"
  },
  "llama-3.3-70b-versatile": {
    inputPer1M: 0.59,
    outputPer1M: 0.79,
    label: "Llama 3.3 70B Versatile (Frontier)"
  },
  "qwen2.5-coder:7b": {
    inputPer1M: 0,
    outputPer1M: 0,
    label: "Qwen 2.5 Coder 7B (Local Ollama)"
  },
  "qwen2.5-coder:14b": {
    inputPer1M: 0,
    outputPer1M: 0,
    label: "Qwen 2.5 Coder 14B (Local Ollama)"
  }
};
function getModelPricing(model, tier) {
  if (MODEL_PRICING[model])
    return MODEL_PRICING[model];
  let lower = model.toLowerCase();
  for (let [key, pricing] of Object.entries(MODEL_PRICING))
    if (lower.includes(key))
      return pricing;
  return tier === "frontier" ? MODEL_PRICING[DEFAULT_FRONTIER_MODEL] : MODEL_PRICING[DEFAULT_FAST_MODEL];
}
export {
  DEFAULT_COMPLEXITY_THRESHOLD,
  DEFAULT_FAST_MODEL,
  DEFAULT_FRONTIER_MODEL,
  DEFAULT_WORKSPACE_ID,
  MODEL_PRICING,
  PLAN_TOKEN_LIMITS,
  getModelPricing
};
