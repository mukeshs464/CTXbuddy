// packages/router/dist/syntaxGate.js
import path from "node:path";
import Parser from "../../vendor/web-tree-sitter.js";
import { GRAMMAR_FILES, grammarDir } from "../../compiler/dist/index.js";
var FENCE_LANG_MAP = {
  ts: "typescript",
  typescript: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  javascript: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  py: "python",
  python: "python",
  java: "java",
  go: "go",
  golang: "go",
  rs: "rust",
  rust: "rust",
  cs: "csharp",
  csharp: "csharp",
  "c#": "csharp",
  rb: "ruby",
  ruby: "ruby",
  swift: "swift",
  c: "c",
  h: "cpp",
  cpp: "cpp",
  cc: "cpp",
  "c++": "cpp"
}, NON_CODE_FENCE_LANGS = /* @__PURE__ */ new Set([
  "text",
  "txt",
  "md",
  "markdown",
  "bash",
  "sh",
  "shell",
  "zsh",
  "powershell",
  "ps1",
  "yaml",
  "yml",
  "toml",
  "ini",
  "diff",
  "patch",
  "sql",
  "html",
  "css",
  "scss",
  "xml",
  "mermaid",
  "plaintext"
]), REFUSAL_PATTERNS = [
  /^\s*(?:i'?m sorry|i apologize|i cannot|i can't|as an ai\b|i am unable to|cannot fulfill this request)/i,
  /\b(?:unable to complete this request|cannot provide (?:the|a) (?:solution|code|implementation))\b/i
], sharedInitPromise = null, sharedLanguages = /* @__PURE__ */ new Map();
async function ensureTreeSitterInit() {
  sharedInitPromise || (sharedInitPromise = Parser.init()), await sharedInitPromise;
}
async function loadGrammar(lang) {
  await ensureTreeSitterInit();
  let cached = sharedLanguages.get(lang);
  if (cached)
    return cached;
  let wasmPath = path.join(grammarDir(), GRAMMAR_FILES[lang]), loaded = await Parser.Language.load(wasmPath);
  return sharedLanguages.set(lang, loaded), loaded;
}
function guessLanguage(code, defaultLanguage) {
  if (defaultLanguage)
    return defaultLanguage;
  let trimmed = code.trim();
  return trimmed ? /^\s*(?:def |class \w+\s*\(|from \w+ import |import \w+\s*$)/m.test(trimmed) ? "python" : /\b(?:interface |type \w+\s*=|export (?:async )?function|:\s*(?:string|number|boolean|Promise<|Record<|void))\b/.test(trimmed) ? "typescript" : /\b(?:function |const |let |var |=>|export |import )\b/.test(trimmed) ? "javascript" : null : null;
}
function extractFencedBlocks(text, defaultLanguage) {
  let blocks = [], fenceRegex = /```([a-zA-Z0-9_+#-]*)[ \t]*\r?\n([\s\S]*?)```/g, match, lastMatchEnd = 0;
  for (; (match = fenceRegex.exec(text)) !== null; ) {
    let rawLang = (match[1] ?? "").trim().toLowerCase(), code = match[2] ?? "";
    lastMatchEnd = fenceRegex.lastIndex;
    let language = null;
    rawLang === "json" || rawLang === "jsonc" ? language = "json" : rawLang && FENCE_LANG_MAP[rawLang] ? language = FENCE_LANG_MAP[rawLang] : rawLang ? NON_CODE_FENCE_LANGS.has(rawLang) || (language = null) : language = guessLanguage(code, defaultLanguage), blocks.push({
      index: blocks.length + 1,
      rawLang: rawLang || (language ?? "unknown"),
      language,
      code
    });
  }
  let remainder = text.slice(lastMatchEnd), openFenceMatch = /```([a-zA-Z0-9_+#-]*)[ \t]*\r?\n([\s\S]*)$/.exec(remainder);
  if (openFenceMatch) {
    let rawLang = (openFenceMatch[1] ?? "").trim().toLowerCase(), code = openFenceMatch[2] ?? "", language = rawLang === "json" ? "json" : rawLang && FENCE_LANG_MAP[rawLang] ? FENCE_LANG_MAP[rawLang] : rawLang ? null : guessLanguage(code, defaultLanguage);
    return {
      blocks,
      hasUnclosedFence: !0,
      trailingUnclosed: {
        index: blocks.length + 1,
        rawLang: rawLang || (language ?? "unknown"),
        language,
        code
      }
    };
  }
  return { blocks, hasUnclosedFence: !1 };
}
function collectTreeSitterErrors(root, code, blockIndex, language) {
  let details = [], lines = code.split(/\r?\n/), seenKeys = /* @__PURE__ */ new Set();
  function walk(node) {
    if (!(details.length >= 5)) {
      if (node.isMissing) {
        let line = node.startPosition.row + 1, column = node.startPosition.column + 1, key = `missing:${line}:${column}:${node.type}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          let snippet = (lines[line - 1] ?? "").trim().slice(0, 80);
          details.push({
            blockIndex,
            language,
            line,
            column,
            message: `Missing expected token "${node.type}"`,
            snippet
          });
        }
        return;
      }
      if (node.type === "ERROR") {
        let line = node.startPosition.row + 1, column = node.startPosition.column + 1, key = `error:${line}:${column}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          let snippet = node.text.split(/\r?\n/)[0]?.trim().slice(0, 80) || (lines[line - 1] ?? "").trim().slice(0, 80);
          details.push({
            blockIndex,
            language,
            line,
            column,
            message: `Syntax error near "${snippet || "<unexpected token>"}"`,
            snippet
          });
        }
        return;
      }
      if (node.hasError)
        for (let child of node.children)
          (child.hasError || child.isMissing || child.type === "ERROR") && walk(child);
    }
  }
  return walk(root), details.length === 0 && root.hasError && details.push({
    blockIndex,
    language,
    line: 1,
    column: 1,
    message: `Tree-sitter reported a syntax error in ${language} block`,
    snippet: (lines[0] ?? "").trim().slice(0, 80)
  }), details;
}
function checkDelimiterBalance(code) {
  let stack = [], pairs = { "(": ")", "{": "}", "[": "]" }, closers = /* @__PURE__ */ new Set([")", "}", "]"]), inSingle = !1, inDouble = !1, inTemplate = !1, inLineComment = !1, inBlockComment = !1, line = 1;
  for (let i = 0; i < code.length; i++) {
    let ch = code[i], next = code[i + 1];
    if (ch === `
`) {
      line++, inLineComment = !1;
      continue;
    }
    if (!inLineComment) {
      if (inBlockComment) {
        ch === "*" && next === "/" && (inBlockComment = !1, i++);
        continue;
      }
      if (inSingle) {
        ch === "\\" ? i++ : ch === "'" && (inSingle = !1);
        continue;
      }
      if (inDouble) {
        ch === "\\" ? i++ : ch === '"' && (inDouble = !1);
        continue;
      }
      if (inTemplate) {
        ch === "\\" ? i++ : ch === "`" && (inTemplate = !1);
        continue;
      }
      if (ch === "/" && next === "/") {
        inLineComment = !0, i++;
        continue;
      }
      if (ch === "/" && next === "*") {
        inBlockComment = !0, i++;
        continue;
      }
      if (ch === "'") {
        inSingle = !0;
        continue;
      }
      if (ch === '"') {
        inDouble = !0;
        continue;
      }
      if (ch === "`") {
        inTemplate = !0;
        continue;
      }
      if (pairs[ch])
        stack.push({ ch, line });
      else if (closers.has(ch)) {
        let top = stack.pop();
        if (!top || pairs[top.ch] !== ch)
          return `Unmatched closing delimiter "${ch}" on line ${line}`;
      }
    }
  }
  if (stack.length > 0) {
    let unclosed = stack[stack.length - 1];
    return `Unclosed delimiter "${unclosed.ch}" opened on line ${unclosed.line} (missing "${pairs[unclosed.ch]}")`;
  }
  return null;
}
var SyntaxGate = class {
  parser = null;
  async getParser() {
    return await ensureTreeSitterInit(), this.parser || (this.parser = new Parser()), this.parser;
  }
  async verifyCodeBlock(block) {
    let errors = [], details = [];
    if (!block.language)
      return { errors, details, checked: !1 };
    if (block.language === "json") {
      try {
        JSON.parse(block.code);
      } catch (err) {
        let msg = err instanceof Error ? err.message : String(err);
        errors.push(`Block #${block.index} (json): Invalid JSON - ${msg}`), details.push({
          blockIndex: block.index,
          language: "json",
          line: 1,
          column: 1,
          message: msg,
          snippet: block.code.trim().slice(0, 80)
        });
      }
      return { errors, details, checked: !0 };
    }
    let grammar = await loadGrammar(block.language), parser = await this.getParser();
    parser.setLanguage(grammar);
    let tree = parser.parse(block.code);
    try {
      if (tree.rootNode.hasError) {
        let found = collectTreeSitterErrors(tree.rootNode, block.code, block.index, block.language);
        for (let d of found)
          details.push(d), errors.push(`Block #${d.blockIndex} (${d.language}) line ${d.line}, col ${d.column}: ${d.message}`);
      }
    } finally {
      tree.delete();
    }
    if (errors.length === 0 && /^(?:typescript|tsx|javascript|java)$/.test(block.language)) {
      let delimiterErr = checkDelimiterBalance(block.code);
      delimiterErr && errors.push(`Block #${block.index} (${block.language}): ${delimiterErr}`);
    }
    return { errors, details, checked: !0 };
  }
  async verify(output, defaultLanguage) {
    let trimmed = output?.trim() ?? "";
    if (trimmed.length < 5)
      return {
        passed: !1,
        errors: ["Model returned empty or trivially short output"],
        checkedBlocks: 0,
        confidence: 0,
        details: []
      };
    let errors = [], details = [], checkedBlocks = 0, { blocks, hasUnclosedFence, trailingUnclosed } = extractFencedBlocks(output, defaultLanguage);
    if (hasUnclosedFence && (errors.push("Unclosed fenced code block detected (missing closing ``` delimiter)"), trailingUnclosed && trailingUnclosed.code.trim().length > 0)) {
      let res = await this.verifyCodeBlock(trailingUnclosed);
      res.checked && checkedBlocks++, errors.push(...res.errors), details.push(...res.details);
    }
    for (let block of blocks) {
      if (!block.code.trim())
        continue;
      let res = await this.verifyCodeBlock(block);
      res.checked && checkedBlocks++, errors.push(...res.errors), details.push(...res.details);
    }
    if (blocks.length === 0 && !hasUnclosedFence) {
      if (REFUSAL_PATTERNS.some((p) => p.test(trimmed)))
        errors.push("Model output appears to be a refusal or inability statement without code");
      else if (/^(?:export\s+|import\s+|function\s+|async\s+function\s+|class\s+|interface\s+|type\s+|const\s+|def\s+)/m.test(trimmed)) {
        let guessed = guessLanguage(trimmed, defaultLanguage);
        if (guessed) {
          let res = await this.verifyCodeBlock({
            index: 1,
            rawLang: guessed,
            language: guessed,
            code: trimmed
          });
          res.checked && checkedBlocks++, errors.push(...res.errors), details.push(...res.details);
        }
      }
    }
    let passed = errors.length === 0, confidence = passed ? checkedBlocks > 0 ? 0.98 : 0.85 : Number(Math.max(0.05, 0.42 - errors.length * 0.12).toFixed(2));
    return {
      passed,
      errors,
      checkedBlocks,
      confidence,
      details
    };
  }
}, defaultGate = new SyntaxGate();
async function verifyResponseSyntax(output, defaultLanguage) {
  return defaultGate.verify(output, defaultLanguage);
}
export {
  SyntaxGate,
  verifyResponseSyntax
};
