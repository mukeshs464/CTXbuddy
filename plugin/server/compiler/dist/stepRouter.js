// packages/compiler/dist/stepRouter.js
var RUNGS = [
  { tier: "small", effort: "low", agent: "ctx-scout" },
  { tier: "mid", effort: "medium", agent: "ctx-builder" },
  { tier: "mid", effort: "high", agent: "ctx-builder-high" },
  { tier: "strong", effort: "high", agent: "ctx-expert" }
], STEP_PATTERNS = [
  ["check", /^\s*(?:please\s+)?(?:re-?)?(?:run|execute)\b.*\b(?:tests?|build|lint|type-?check|benchmarks?)\b/i],
  ["diagnose", /\b(?:slow|latency|timeouts?|debug|root cause|race condition|deadlock|memory leak|crash(?:es|ing)?|bottleneck|n\+1|why (?:is|does|do|are|did))\b/i],
  ["plan", /\b(?:plan|architect(?:ure)?|design (?:a|an|the)|redesign|refactor(?:ing)?|migrat(?:e|ion)|rewrite|restructure|trade-?offs?)\b/i],
  ["read", /^\s*(?:please\s+)?(?:explain|describe|summari[sz]e|find|list|show|where|what|which|who|how (?:does|do|is|are)|read|look (?:at|up|for))\b/i]
], SMALL_EDIT = /\b(?:typo|rename|comment|docstring|format(?:ting)?|bump|wording|log line)\b/i, WIDE_EDIT = /\b(?:all|every|everywhere|across|each)\b/i, HIGH_COMPLEXITY = 0.55, TRIVIAL_COMPLEXITY = 0.15, SMALL_JOB_TOKENS = 6e3, LARGE_CHAT_TOKENS = 15e4;
function classifyStep(task) {
  return STEP_PATTERNS.find(([, re]) => re.test(task))?.[0] ?? "write";
}
function firstRung(step, task, complex) {
  switch (step) {
    case "read":
      return [0, "reading and searching need little reasoning"];
    case "plan":
      return [3, "a wrong plan costs more than a strong model"];
    case "diagnose":
    case "check":
      return [2, "finding a cause needs reasoning over little code"];
    case "write":
      return isSmallEdit(task) ? [0, "small local edit"] : complex ? [2, "edit that touches several files"] : [1, "ordinary edit"];
  }
}
function isSmallEdit(task) {
  return SMALL_EDIT.test(task) && !WIDE_EDIT.test(task);
}
function routeStep(request) {
  let { task } = request, step = request.step ?? classifyStep(task), failures = Math.max(0, Math.floor(request.failures ?? 0));
  if (step === "check" && failures === 0)
    return {
      step,
      tier: "none",
      effort: null,
      agent: null,
      reason: "run the command; its exit code is the answer, so no model is needed"
    };
  let complex = (request.complexity ?? 0) >= HIGH_COMPLEXITY, [start, why] = firstRung(step, task, complex), climbs = step === "check" ? failures - 1 : failures, rung = RUNGS[Math.min(RUNGS.length - 1, start + climbs)], largeChat = (request.chatTokens ?? 0) >= LARGE_CHAT_TOKENS, small = !largeChat && request.codeTokens !== void 0 && request.codeTokens < SMALL_JOB_TOKENS || !largeChat && request.complexity !== void 0 && request.complexity < TRIVIAL_COMPLEXITY || step === "write" && isSmallEdit(task);
  return {
    step,
    tier: rung.tier,
    effort: rung.effort,
    agent: small && failures === 0 ? null : rung.agent,
    reason: climbs > 0 ? `${why}; moved up after ${failures} failure(s)` : small && failures === 0 ? `${why}; small job, so starting a subagent would cost more than it saves` : largeChat ? `${why}; this chat is long, and a helper does not send it again with every step` : why
  };
}
export {
  HIGH_COMPLEXITY,
  LARGE_CHAT_TOKENS,
  RUNGS,
  SMALL_JOB_TOKENS,
  classifyStep,
  routeStep
};
