// packages/router/dist/shadowCalibration.js
var CODE_STOP_WORDS = /* @__PURE__ */ new Set([
  "const",
  "let",
  "var",
  "function",
  "return",
  "export",
  "import",
  "from",
  "default",
  "class",
  "interface",
  "type",
  "enum",
  "async",
  "await",
  "public",
  "private",
  "protected",
  "readonly",
  "string",
  "number",
  "boolean",
  "void",
  "any",
  "unknown",
  "null",
  "undefined",
  "true",
  "false",
  "this",
  "self",
  "def",
  "none",
  "pass",
  "else",
  "elif",
  "try",
  "catch",
  "throw",
  "new",
  "for",
  "while",
  "switch",
  "case",
  "break",
  "continue",
  "simulated",
  "tier",
  "fast",
  "frontier",
  "model"
]);
function extractCodeText(output) {
  let blocks = [], regex = /```[a-zA-Z0-9_+-]*[ \t]*\r?\n([\s\S]*?)```/g, match;
  for (; (match = regex.exec(output)) !== null; )
    match[1]?.trim() && blocks.push(match[1]);
  return {
    code: blocks.length > 0 ? blocks.join(`
`) : output,
    blockCount: blocks.length
  };
}
function extractSemanticTokens(text) {
  let tokens = /* @__PURE__ */ new Set(), rawIdentifiers = text.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [];
  for (let ident of rawIdentifiers) {
    let lowerFull = ident.toLowerCase();
    lowerFull.length >= 3 && !CODE_STOP_WORDS.has(lowerFull) && tokens.add(lowerFull);
    let parts = ident.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !CODE_STOP_WORDS.has(p));
    for (let part of parts)
      tokens.add(part);
  }
  return tokens;
}
function extractDeclaredSymbols(code) {
  let declared = /* @__PURE__ */ new Set(), patterns = [
    /\b(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z_][a-zA-Z0-9_]*)/g,
    /\b(?:export\s+)?(?:class|interface|type|enum)\s+([a-zA-Z_][a-zA-Z0-9_]*)/g,
    /\bdef\s+([a-zA-Z_][a-zA-Z0-9_]*)/g
  ];
  for (let pattern of patterns) {
    let m;
    for (; (m = pattern.exec(code)) !== null; )
      if (m[1]) {
        let subparts = m[1].replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length >= 3 && !CODE_STOP_WORDS.has(p));
        for (let p of subparts)
          declared.add(p);
      }
  }
  return declared;
}
function computeF1(a, b) {
  if (a.size === 0 && b.size === 0)
    return 1;
  if (a.size === 0 || b.size === 0)
    return 0;
  let intersection = 0;
  for (let item of a)
    b.has(item) && intersection++;
  return 2 * intersection / (a.size + b.size);
}
function computeShapeScore(fastCode, fastBlocks, frontierCode, frontierBlocks) {
  let features = [
    fastBlocks > 0 == frontierBlocks > 0,
    /\b(?:export\s+|def\s+|function\s+|class\s+)/.test(fastCode) === /\b(?:export\s+|def\s+|function\s+|class\s+)/.test(frontierCode),
    /\breturn\b/.test(fastCode) === /\breturn\b/.test(frontierCode),
    /(?::\s*[A-Z]?[a-zA-Z0-9_<>\[\]| ]+|->\s*[a-zA-Z0-9_\[\], ]+)/.test(fastCode) === /(?::\s*[A-Z]?[a-zA-Z0-9_<>\[\]| ]+|->\s*[a-zA-Z0-9_\[\], ]+)/.test(frontierCode)
  ], matched = features.filter(Boolean).length / features.length, fastLen = Math.max(1, fastCode.trim().length), frontierLen = Math.max(1, frontierCode.trim().length), lenRatio = Math.min(fastLen, frontierLen) / Math.max(fastLen, frontierLen), completeness = Math.min(1, 0.35 + 0.65 * Math.sqrt(lenRatio));
  return 0.6 * matched + 0.4 * completeness;
}
async function scoreShadowParity(fastOutput, frontierOutput, language, syntaxGate, threshold = 0.9) {
  let [fastGate, frontierGate] = await Promise.all([
    syntaxGate.verify(fastOutput, language),
    syntaxGate.verify(frontierOutput, language)
  ]), astParity;
  fastGate.passed ? fastGate.checkedBlocks > 0 ? astParity = 1 : frontierGate.checkedBlocks > 0 ? astParity = 0.65 : astParity = 0.95 : astParity = (fastGate.details?.length ?? 0) === 0 && fastGate.errors.length === 1 && /unclosed/i.test(fastGate.errors[0]) ? 0.5 : 0;
  let fastExtracted = extractCodeText(fastOutput), frontierExtracted = extractCodeText(frontierOutput), fastTokens = extractSemanticTokens(fastExtracted.code), frontierTokens = extractSemanticTokens(frontierExtracted.code), tokenF1 = computeF1(fastTokens, frontierTokens), fastDeclared = extractDeclaredSymbols(fastExtracted.code), frontierDeclared = extractDeclaredSymbols(frontierExtracted.code), declF1 = fastDeclared.size > 0 && frontierDeclared.size > 0 ? computeF1(fastDeclared, frontierDeclared) : tokenF1, shapeScore = computeShapeScore(fastExtracted.code, fastExtracted.blockCount, frontierExtracted.code, frontierExtracted.blockCount), rawStructural = 0.45 * tokenF1 + 0.25 * declF1 + 0.3 * shapeScore;
  fastGate.passed || (rawStructural *= 0.55);
  let structuralParity = Number(Math.min(0.99, Math.max(0, rawStructural)).toFixed(3)), overallParity = Number((0.55 * astParity + 0.45 * structuralParity).toFixed(3)), passedThreshold = overallParity >= threshold, notes = fastGate.passed ? `AST verified (${fastGate.checkedBlocks} block${fastGate.checkedBlocks === 1 ? "" : "s"}); ${(structuralParity * 100).toFixed(1)}% structural & symbol parity vs Frontier` : `Fast-tier AST check failed (${fastGate.errors.length} error${fastGate.errors.length === 1 ? "" : "s"}): ${fastGate.errors[0]}`;
  return {
    astParity,
    structuralParity,
    overallParity,
    passedThreshold,
    fastSyntaxPassed: fastGate.passed,
    frontierSyntaxPassed: frontierGate.passed,
    notes
  };
}
export {
  scoreShadowParity
};
