// packages/compiler/dist/parser.js
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Parser from "../../vendor/web-tree-sitter.js";
import { bodyNode, findDeclarations, findImports, GRAMMAR_FILES, HASH_COMMENTS, hasRules, usedNames } from "./languages.js";
import { countTokens } from "./tokenizer.js";
import { planFileRename } from "./rename.js";
import { normalizeRoutePath } from "./routePath.js";
import { readGuards } from "./guards.js";
import { loopedCalls } from "./pages.js";
import { topLevelPieces } from "./topLevel.js";
var require2 = createRequire(import.meta.url), grammarDir = () => fileURLToPath(new URL("../../grammars/", import.meta.url)), AstParser = class {
  initialized = !1;
  languages = /* @__PURE__ */ new Map();
  parser = null;
  async init() {
    this.initialized || (await Parser.init(), this.parser = new Parser(), this.initialized = !0);
  }
  async getLanguage(lang) {
    await this.init();
    let cached = this.languages.get(lang);
    if (cached)
      return cached;
    let wasmPath = path.join(grammarDir(), GRAMMAR_FILES[lang]), loaded = await Parser.Language.load(wasmPath);
    return this.languages.set(lang, loaded), loaded;
  }
  /** True when tree-sitter finds a syntax error in `source`. */
  async hasSyntaxError(source, language) {
    let lang = await this.getLanguage(language);
    if (!this.parser)
      throw new Error("AstParser failed to initialize");
    this.parser.setLanguage(lang);
    let tree = this.parser.parse(source), bad = tree.rootNode.hasError;
    return tree.delete(), bad;
  }
  async planRename(source, language, name, newName, options) {
    let lang = await this.getLanguage(language);
    if (!this.parser)
      throw new Error("AstParser failed to initialize");
    this.parser.setLanguage(lang);
    let tree = this.parser.parse(source), plan = planFileRename(tree.rootNode, language, name, newName, options);
    return tree.delete(), plan;
  }
  /** Calls that wait for something inside a loop; see `loopedCalls`. */
  async loopedCalls(source, language) {
    return this.readTree(source, language, loopedCalls);
  }
  /** Who a file lets reach its pages; see `readGuards`. */
  async guards(source, language) {
    return this.readTree(source, language, readGuards);
  }
  async readTree(source, language, read) {
    let lang = await this.getLanguage(language);
    if (!this.parser)
      throw new Error("AstParser failed to initialize");
    this.parser.setLanguage(lang);
    let tree = this.parser.parse(source), result = read(tree.rootNode, language);
    return tree.delete(), result;
  }
  async parseFile(relativeFilePath, source, language) {
    let lang = await this.getLanguage(language);
    if (!this.parser)
      throw new Error("AstParser failed to initialize");
    this.parser.setLanguage(lang);
    let tree = this.parser.parse(source), lines = source.split(/\r?\n/);
    if (hasRules(language)) {
      let declared = extractByRules(tree.rootNode, relativeFilePath, language, lines), parsed = {
        language,
        imports: findImports(tree.rootNode, language).filter(Boolean),
        importBindings: {},
        routerMounts: [],
        symbols: [...declared, ...extractTopLevel(tree.rootNode, relativeFilePath, language, lines, declared, {})],
        rawTokens: countTokens(source)
      };
      return tree.delete(), parsed;
    }
    let imports = extractImports(tree.rootNode, language), importBindings = extractImportBindings(source, language), routerPrefixes = extractRouterPrefixes(source, language), routerMounts = extractRouterMounts(source, language), symbols = [];
    return language === "java" ? extractJavaSymbols(tree.rootNode, relativeFilePath, lines, symbols) : language === "python" ? extractPythonSymbols(tree.rootNode, relativeFilePath, lines, symbols, routerPrefixes) : extractTsJsSymbols(tree.rootNode, relativeFilePath, language, lines, symbols, routerPrefixes), symbols.push(...extractTopLevel(tree.rootNode, relativeFilePath, language, lines, symbols, importBindings)), tree.delete(), {
      language,
      imports,
      importBindings,
      routerMounts,
      symbols,
      rawTokens: countTokens(source)
    };
  }
};
function extractImports(root, language) {
  let imports = /* @__PURE__ */ new Set();
  function walk(node) {
    if (language === "python") {
      if (node.type === "import_from_statement") {
        let mod = node.childForFieldName("module_name");
        mod && imports.add(mod.text);
      } else if (node.type === "import_statement") {
        for (let child of node.namedChildren)
          if (child.type === "dotted_name" || child.type === "aliased_import") {
            let nameNode = child.type === "aliased_import" ? child.childForFieldName("name") : child;
            nameNode && imports.add(nameNode.text);
          }
      }
    } else if (language === "java")
      node.type === "import_declaration" && node.namedChildren[0] && imports.add(node.namedChildren[0].text);
    else if (node.type === "import_statement" || node.type === "export_statement") {
      let sourceNode = node.childForFieldName("source");
      sourceNode && imports.add(stripQuotes(sourceNode.text));
    } else if (node.type === "call_expression") {
      let fn = node.childForFieldName("function"), args = node.childForFieldName("arguments");
      if (fn && (fn.text === "require" || fn.text === "import") && args) {
        let firstArg = args.namedChildren[0];
        firstArg?.type === "string" && imports.add(stripQuotes(firstArg.text));
      }
    }
    for (let child of node.namedChildren)
      walk(child);
  }
  return walk(root), Array.from(imports);
}
function stripQuotes(text) {
  return text.replace(/^['"`]|['"`]$/g, "");
}
function getLeadingDocComment(lines, startRow, hash = !0) {
  let collected = [], row = startRow - 1, inBlockComment = !1;
  for (; row >= 0; ) {
    let trimmed = lines[row].trim();
    if (!trimmed) {
      if (collected.length > 0)
        break;
      row--;
      continue;
    }
    if (trimmed.endsWith("*/")) {
      if (inBlockComment = !0, collected.unshift(lines[row]), trimmed.startsWith("/*")) {
        inBlockComment = !1;
        break;
      }
      row--;
      continue;
    }
    if (inBlockComment) {
      if (collected.unshift(lines[row]), trimmed.startsWith("/*")) {
        inBlockComment = !1;
        break;
      }
      row--;
      continue;
    }
    if (trimmed.startsWith("//") || hash && trimmed.startsWith("#")) {
      collected.unshift(lines[row]), row--;
      continue;
    }
    break;
  }
  return collected.join(`
`);
}
var USES_NAME = /^(?:type_annotation|jsx_opening_element|jsx_self_closing_element|extends_clause|class_heritage|arguments|argument_list)$/, CALL = /^(?:call_expression|call|method_invocation|invocation_expression|(?:function|member|nullsafe_member|scoped)_call_expression|object_creation_expression)$/, PLAIN_NAME = /^(?:(?:simple_|field_|property_|private_property_|type_)?identifier|name|constant)$/, LONGER_NAME = /^(?:member_expression|attribute|selector_expression|field_expression|scoped_identifier|qualified_identifier|qualified_name|member_access_expression|navigation_expression|navigation_suffix|generic_function|generic_name|template_function|template_method|additive_expression)$/;
function calledName(callee) {
  if (!callee)
    return;
  if (PLAIN_NAME.test(callee.type))
    return callee.text;
  if (!LONGER_NAME.test(callee.type))
    return;
  let parts = callee.namedChildren.filter((c) => !/type_argument|template_argument/.test(c.type));
  return calledName(parts[parts.length - 1]);
}
function collectReferencedNames(node, selfName) {
  let refs = /* @__PURE__ */ new Set(), skip = /* @__PURE__ */ new Set([
    selfName,
    "string",
    "number",
    "boolean",
    "void",
    "any",
    "unknown",
    "never",
    "null",
    "undefined",
    "Promise",
    "Array",
    "Record",
    "Map",
    "Set",
    "Error",
    "console",
    "Math",
    "JSON",
    "Object",
    "self",
    "this"
  ]);
  function walk(n) {
    if (CALL.test(n.type)) {
      let called = calledName(n.childForFieldName("function") ?? n.childForFieldName("name") ?? n.childForFieldName("method") ?? n.childForFieldName("type") ?? n.namedChildren[0]);
      called && refs.add(called);
    } else if (n.type === "new_expression") {
      let ctor = n.childForFieldName("constructor");
      ctor?.type === "identifier" && refs.add(ctor.text);
    } else (n.type === "type_identifier" || n.type === "identifier" && USES_NAME.test(n.parent?.type ?? "")) && refs.add(n.text);
    for (let child of n.namedChildren)
      walk(child);
  }
  return walk(node), Array.from(refs).filter((r) => r.length > 1 && !skip.has(r));
}
function joinRoutePrefix(prefix, routePath) {
  let normPrefix = normalizeRoutePath(prefix), normRoute = normalizeRoutePath(routePath);
  return normPrefix === "/" ? normRoute : normRoute === "/" ? normPrefix : normRoute === normPrefix || normRoute.startsWith(`${normPrefix}/`) ? normRoute : normalizeRoutePath(`${normPrefix}${normRoute}`);
}
function extractImportBindings(source, language) {
  let bindings = {};
  if (language === "python") {
    let fromRe = /^\s*from\s+([a-zA-Z0-9_.]+)\s+import\s+([^\n#]+)/gm, m;
    for (; (m = fromRe.exec(source)) !== null; ) {
      let mod = m[1], namesPart = m[2].replace(/[()]/g, "");
      for (let rawItem of namesPart.split(",")) {
        let trimmed = rawItem.trim();
        if (!trimmed || trimmed === "*")
          continue;
        let aliasMatch = /^([a-zA-Z0-9_]+)\s+as\s+([a-zA-Z0-9_]+)$/.exec(trimmed);
        aliasMatch ? bindings[aliasMatch[2]] = `${mod}.${aliasMatch[1]}` : bindings[trimmed] = `${mod}.${trimmed}`;
      }
    }
    let impRe = /^\s*import\s+([a-zA-Z0-9_.]+)(?:\s+as\s+([a-zA-Z0-9_]+))?/gm;
    for (; (m = impRe.exec(source)) !== null; ) {
      let mod = m[1], local = m[2] ?? mod.split(".").pop() ?? mod;
      bindings[local] = mod;
    }
  } else {
    let defaultRe = /import\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s+from\s+["']([^"']+)["']/g, m;
    for (; (m = defaultRe.exec(source)) !== null; )
      bindings[m[1]] = m[2];
    let namedRe = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
    for (; (m = namedRe.exec(source)) !== null; ) {
      let spec = m[2];
      for (let rawItem of m[1].split(",")) {
        let trimmed = rawItem.trim();
        if (!trimmed)
          continue;
        let aliasMatch = /^([a-zA-Z_$][a-zA-Z0-9_$]*)\s+as\s+([a-zA-Z_$][a-zA-Z0-9_$]*)$/.exec(trimmed);
        aliasMatch ? bindings[aliasMatch[2]] = spec : bindings[trimmed] = spec;
      }
    }
    let reqRe = /(?:const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*require\(\s*["']([^"']+)["']\s*\)/g;
    for (; (m = reqRe.exec(source)) !== null; )
      bindings[m[1]] = m[2];
  }
  return bindings;
}
function extractRouterPrefixes(source, language) {
  let prefixes = /* @__PURE__ */ new Map();
  if (language === "python") {
    let apiRouterRe = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*APIRouter\([\s\S]*?prefix\s*=\s*["'](\/[^"']*)["'][^)]*\)/g, m;
    for (; (m = apiRouterRe.exec(source)) !== null; )
      prefixes.set(m[1], normalizeRoutePath(m[2]));
    let bpRe = /\b([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*Blueprint\([\s\S]*?url_prefix\s*=\s*["'](\/[^"']*)["'][^)]*\)/g;
    for (; (m = bpRe.exec(source)) !== null; )
      prefixes.set(m[1], normalizeRoutePath(m[2]));
  }
  return prefixes;
}
function splitArguments(source, from) {
  let args = [], depth = 0, start = from, quote = "";
  for (let i = from; i < Math.min(source.length, from + 2e3); i++) {
    let c = source[i];
    if (quote)
      c === "\\" ? i++ : c === quote && (quote = "");
    else if (c === '"' || c === "'" || c === "`")
      quote = c;
    else if ("([{".includes(c))
      depth++;
    else if (depth > 0 && ")]}".includes(c))
      depth--;
    else if (depth === 0 && (c === "," || c === ")")) {
      if (args.push(source.slice(start, i).trim()), c === ")")
        return args;
      start = i + 1;
    }
  }
  return args;
}
function extractRouterMounts(source, language) {
  let mounts = [], seen = /* @__PURE__ */ new Set(), pushMount = (targetName, rawPrefix, spec) => {
    let prefix = normalizeRoutePath(rawPrefix), key = `${targetName}::${prefix}`;
    seen.has(key) || (seen.add(key), mounts.push({ targetName, prefix, ...spec ? { spec } : {} }));
  };
  if (language === "python") {
    let incRe = /\binclude_router\(\s*([a-zA-Z_][a-zA-Z0-9_.]*)\s*,[\s\S]*?prefix\s*=\s*["'](\/[^"']*)["'][^)]*\)/g, m;
    for (; (m = incRe.exec(source)) !== null; )
      pushMount(m[1], m[2]);
    let regBpRe = /\bregister_blueprint\(\s*([a-zA-Z_][a-zA-Z0-9_.]*)\s*,[\s\S]*?url_prefix\s*=\s*["'](\/[^"']*)["'][^)]*\)/g;
    for (; (m = regBpRe.exec(source)) !== null; )
      pushMount(m[1], m[2]);
  } else {
    let useRe = /\b(?:app|api|server|\w*[rR]outer)\.(?:use|route)\(\s*["'](\/[^"']*)["']\s*,/g, m;
    for (; (m = useRe.exec(source)) !== null; )
      for (let candidate of splitArguments(source, m.index + m[0].length)) {
        let required = /^require\(\s*["']([^"']+)["']\s*\)(?:\.\w+)*$/.exec(candidate)?.[1];
        required ? pushMount(required, m[1], required) : /^[a-zA-Z_$][a-zA-Z0-9_$.]*$/.test(candidate) && pushMount(candidate, m[1]);
      }
  }
  return mounts;
}
function extractRoutesFromText(text, routerPrefixes = /* @__PURE__ */ new Map()) {
  let defined = /* @__PURE__ */ new Set(), called = /* @__PURE__ */ new Set(), pyDecoRe = /@([a-zA-Z_][a-zA-Z0-9_]*)\.(?:get|post|put|patch|delete|api_route|route)\(\s*["'](\/[^"']*)["']/gi, m;
  for (; (m = pyDecoRe.exec(text)) !== null; ) {
    let varName = m[1], rawPath = m[2];
    if (!rawPath)
      continue;
    let prefix = routerPrefixes.get(varName);
    prefix ? defined.add(joinRoutePrefix(prefix, rawPath)) : (/^(?:app|router|blueprint|bp)$/i.test(varName) || varName.toLowerCase().includes("router")) && defined.add(normalizeRoutePath(rawPath));
  }
  let jsRouteRe = /\b([a-zA-Z_$][a-zA-Z0-9_$]*)\.(?:get|post|put|patch|delete|all|use)\(\s*["'](\/[^"']*)["']/gi;
  for (; (m = jsRouteRe.exec(text)) !== null; ) {
    let varName = m[1], rawPath = m[2];
    rawPath && (/^(?:app|router)$/i.test(varName) || varName.toLowerCase().includes("router")) && defined.add(normalizeRoutePath(rawPath));
  }
  let callPatterns = [
    /(?:fetch|apiRequest|request|axios(?:\.[a-z]+)?)\(\s*(?:`[^`]*?|\'[^\']*?|"[^"]*?)(\/(?:api|v\d+)\/[a-zA-Z0-9_./:${}-]*)/gi,
    /["'`](\/(?:api|v\d+)\/[a-zA-Z0-9_./:${}-]+)["'`]/gi
  ];
  for (let re of callPatterns)
    for (; (m = re.exec(text)) !== null; )
      if (m[1]) {
        let norm = normalizeRoutePath(m[1]);
        defined.has(norm) || called.add(norm);
      }
  return {
    definedRoutes: Array.from(defined),
    calledRoutes: Array.from(called)
  };
}
function makeSkeletonFromNode(body, language, tokensFull) {
  if (tokensFull <= 450)
    return body;
  let lines = body.split(/\r?\n/);
  if (lines.length <= 28)
    return body;
  let ellipsis = language === "python" ? "    # ..." : language === "ruby" ? "  # ..." : "  // ...", selectedIndices = /* @__PURE__ */ new Set(), headerCap = Math.min(12, lines.length);
  for (let i = 0; i < headerCap; i++)
    selectedIndices.add(i);
  let signalRe = hasRules(language) ? /^\s*(?:(?:pub|public|private|protected|internal|static|override|async|func|fun|fn|def|class|struct|impl|trait|interface|return|throw|raise|panic|defer|if|for|foreach|while|switch|match|when|case|guard|catch|rescue)\b|@)/ : /\b(def |async def |class |function |async function |const handle|export |return |throw |raise |await )|\b(?:for|while)\b.*[({:]|fetch\(|apiRequest\(|axios\.|\/api\/|@(?:app|router|blueprint|bp)\./;
  for (let i = headerCap; i < lines.length && !(selectedIndices.size >= 38); i++)
    signalRe.test(lines[i]) && selectedIndices.add(i);
  lines.length > 1 && selectedIndices.add(lines.length - 1);
  let sorted = Array.from(selectedIndices).sort((a, b) => a - b), out = [], prev = -1, approxChars = 0;
  for (let idx of sorted) {
    prev !== -1 && idx > prev + 1 && (out.push(ellipsis), approxChars += ellipsis.length + 1);
    let line = lines[idx];
    if (out.push(line), approxChars += line.length + 1, prev = idx, approxChars >= 1400) {
      out.push(ellipsis);
      break;
    }
  }
  return out.join(`
`);
}
function makeSignatureFromNode(node, docComment, language) {
  let inner = bodyNode(node), header;
  if (inner) {
    let offset = inner.startIndex - node.startIndex;
    header = node.text.slice(0, offset).trimEnd(), language === "python" ? header = header.endsWith(":") ? `${header} ...` : `${header}: ...` : language === "ruby" ? header = `${header} # ...` : header = `${header} { /* ... */ }`;
  } else
    header = (node.text.split(/\r?\n/)[0] ?? node.text).trimEnd(), hasRules(language) && header.endsWith("{") && (header += " /* ... */ }");
  return docComment ? `${docComment}
${header}` : header;
}
function makeTypeStubFromNode(node, kind, signature) {
  if (kind === "interface" || kind === "type" || kind === "enum") {
    let lines = node.text.split(/\r?\n/);
    return lines.length <= 6 ? node.text : [...lines.slice(0, 5), "  // ... }", "}"].join(`
`);
  }
  return kind === "class" && node.type.endsWith("_declaration") && /^\s*@/.test(node.text) ? signature.split(/\r?\n/).pop() ?? signature : kind === "class" ? `${(node.text.split(/\r?\n/)[0] ?? node.text).replace(/\{[\s\S]*$/, "").trim()} { /* class */ }` : signature.split(/\r?\n/).pop() ?? signature;
}
function isFunctionNode(node) {
  return node.type === "arrow_function" || node.type === "function_expression" || node.type === "function";
}
function wrapsMultiLineFunction(value) {
  return value.type !== "call_expression" || value.endPosition.row - value.startPosition.row < 2 ? !1 : !!value.childForFieldName("arguments")?.namedChildren.some(isFunctionNode);
}
function inlineRouteName(call) {
  if (call?.type !== "call_expression")
    return null;
  let fn = call.childForFieldName("function"), args = call.childForFieldName("arguments")?.namedChildren ?? [];
  if (fn?.type !== "member_expression")
    return null;
  let target = fn.childForFieldName("object")?.text ?? "", verb = fn.childForFieldName("property")?.text ?? "";
  if (!/^(?:app|api|server|fastify)$/i.test(target) && !/router$/i.test(target) || !/^(?:get|post|put|patch|delete|all)$/.test(verb))
    return null;
  let routePath = args[0]?.type === "string" ? stripQuotes(args[0].text) : "";
  return !routePath.startsWith("/") || !args.slice(1).some(isFunctionNode) ? null : `${verb.toUpperCase()} ${routePath}`;
}
var JAVA_KINDS = {
  class_declaration: "class",
  record_declaration: "class",
  interface_declaration: "interface",
  enum_declaration: "enum",
  method_declaration: "method",
  constructor_declaration: "method"
};
function springPaths(node) {
  let modifiers = node.namedChildren.find((c) => c.type === "modifiers")?.text ?? "", m = /@(?:Request|Get|Post|Put|Patch|Delete)Mapping\b(?:\(([^)]*)\))?/.exec(modifiers);
  return m ? { mapped: !0, paths: Array.from((m[1] ?? "").matchAll(/"(\/[^"]*)"/g), (p) => p[1]) } : { mapped: !1, paths: [] };
}
function extractJavaSymbols(root, filePath, lines, out) {
  function walk(node, owner = "", prefixes = []) {
    let kind = JAVA_KINDS[node.type];
    if (!kind) {
      for (let child of node.namedChildren)
        walk(child, owner, prefixes);
      return;
    }
    let name = node.childForFieldName("name")?.text ?? "Anonymous", qualifiedName = owner ? `${owner}.${name}` : name, startLine = node.startPosition.row + 1, docComment = getLeadingDocComment(lines, node.startPosition.row), body = docComment ? `${docComment}
${node.text}` : node.text, signature = makeSignatureFromNode(node, docComment, "java"), typeStub = makeTypeStubFromNode(node, kind, signature), tokensFull = countTokens(body), skeleton = makeSkeletonFromNode(body, "java", tokensFull), spring = springPaths(node), definedRoutes = [];
    if (kind === "method" && spring.mapped)
      for (let prefix of prefixes.length ? prefixes : ["/"])
        for (let p of spring.paths.length ? spring.paths : ["/"])
          definedRoutes.push(joinRoutePrefix(prefix, p));
    if (out.push({
      id: `${filePath}::${qualifiedName}:${startLine}`,
      name,
      qualifiedName,
      kind,
      language: "java",
      filePath,
      startLine,
      endLine: node.endPosition.row + 1,
      exported: /\bpublic\b/.test(node.text.slice(0, node.text.indexOf(name))),
      docComment,
      body,
      skeleton,
      signature,
      typeStub,
      tokensFull,
      tokensSkeleton: countTokens(skeleton),
      tokensSig: countTokens(signature),
      tokensStub: countTokens(typeStub),
      referencedNames: collectReferencedNames(node, name),
      ...definedRoutes.length > 0 ? { definedRoutes } : {}
    }), kind === "method")
      return;
    let bodyNode2 = node.childForFieldName("body");
    for (let child of bodyNode2?.namedChildren ?? [])
      walk(child, qualifiedName, spring.paths);
  }
  walk(root);
}
function extractByRules(root, filePath, language, lines) {
  return findDeclarations(root, language).map(({ node, name, qualifiedName, kind, exported }) => {
    let startLine = node.startPosition.row + 1, docComment = getLeadingDocComment(lines, node.startPosition.row, HASH_COMMENTS.has(language)), body = docComment ? `${docComment}
${node.text}` : node.text, signature = makeSignatureFromNode(node, docComment, language), typeStub = makeTypeStubFromNode(node, kind, signature), tokensFull = countTokens(body), skeleton = makeSkeletonFromNode(body, language, tokensFull), { definedRoutes, calledRoutes } = extractRoutesFromText(node.text);
    return {
      id: `${filePath}::${qualifiedName}:${startLine}`,
      name,
      qualifiedName,
      kind,
      language,
      filePath,
      startLine,
      endLine: node.endPosition.row + 1,
      exported,
      docComment,
      body,
      skeleton,
      signature,
      typeStub,
      tokensFull,
      tokensSkeleton: countTokens(skeleton),
      tokensSig: countTokens(signature),
      tokensStub: countTokens(typeStub),
      referencedNames: usedNames(node, name),
      ...definedRoutes.length > 0 ? { definedRoutes } : {},
      ...calledRoutes.length > 0 ? { calledRoutes } : {}
    };
  });
}
function extractTopLevel(root, filePath, language, lines, declared, importBindings) {
  let pieces = topLevelPieces(root, declared).map(({ nodes, name, isTest }) => {
    let [first, last] = [nodes[0], nodes[nodes.length - 1]], startLine = first.startPosition.row + 1, endLine = last.endPosition.row + 1, docComment = getLeadingDocComment(lines, first.startPosition.row, HASH_COMMENTS.has(language)), code = nodes.length === 1 ? first.text : lines.slice(startLine - 1, endLine).join(`
`), body = docComment ? `${docComment}
${code}` : code, tokensFull = countTokens(body), skeleton = makeSkeletonFromNode(body, language, tokensFull), top = code.split(/\r?\n/), signature = top.length <= 2 ? code.slice(0, 200) : `${top[0].slice(0, 200)} ...`, tokensSig = countTokens(signature), before = (lines[startLine - 1] ?? "").slice(0, first.startPosition.column).trim();
    return {
      id: `${filePath}::${name}:${startLine}`,
      name,
      qualifiedName: name,
      kind: isTest ? "function" : "variable",
      language,
      filePath,
      startLine,
      endLine,
      exported: before.startsWith("export"),
      .../^export(?:\s+default)?$/.test(before) ? { exportText: `${before} ` } : {},
      docComment,
      body,
      skeleton,
      signature,
      typeStub: signature,
      tokensFull,
      tokensSkeleton: countTokens(skeleton),
      tokensSig,
      tokensStub: tokensSig,
      referencedNames: Array.from(new Set(nodes.flatMap((n) => hasRules(language) ? usedNames(n, name) : collectReferencedNames(n, name))))
    };
  }), constants = new Set(pieces.filter((p) => p.kind === "variable" && /^[A-Za-z_$][\w$]*$/.test(p.name)).map((p) => p.name));
  for (let name of Object.keys(importBindings))
    /^[A-Z][A-Z\d_]+$/.test(name) && constants.add(name);
  if (constants.size > 0)
    for (let sym of [...declared, ...pieces]) {
      let known = new Set(sym.referencedNames);
      for (let word of new Set(sym.body.match(/[A-Za-z_$][\w$]*/g)))
        constants.has(word) && word !== sym.name && !known.has(word) && sym.referencedNames.push(word);
    }
  return pieces;
}
function extractTsJsSymbols(root, filePath, language, lines, out, routerPrefixes) {
  function pushSymbol(node, name, qualifiedName, kind, exported) {
    let startLine = node.startPosition.row + 1, endLine = node.endPosition.row + 1, docComment = getLeadingDocComment(lines, node.startPosition.row), body = docComment ? `${docComment}
${node.text}` : node.text, signature = makeSignatureFromNode(node, docComment, language), typeStub = makeTypeStubFromNode(node, kind, signature), tokensFull = countTokens(body), skeleton = makeSkeletonFromNode(body, language, tokensFull), routes = extractRoutesFromText(node.text, routerPrefixes), before = (lines[node.startPosition.row] ?? "").slice(0, node.startPosition.column).trim();
    out.push({
      id: `${filePath}::${qualifiedName}:${startLine}`,
      name,
      qualifiedName,
      kind,
      language,
      filePath,
      startLine,
      endLine,
      exported,
      .../^export(?:\s+default)?$/.test(before) ? { exportText: `${before} ` } : {},
      docComment,
      body,
      skeleton,
      signature,
      typeStub,
      tokensFull,
      tokensSkeleton: countTokens(skeleton),
      tokensSig: countTokens(signature),
      tokensStub: countTokens(typeStub),
      referencedNames: collectReferencedNames(node, name),
      ...routes.definedRoutes.length > 0 ? { definedRoutes: routes.definedRoutes } : {},
      ...routes.calledRoutes.length > 0 ? { calledRoutes: routes.calledRoutes } : {}
    });
  }
  function walk(node, className, parentExported = !1) {
    if (node.type === "export_statement") {
      for (let child of node.namedChildren)
        walk(child, className, !0);
      return;
    }
    if (node.type === "function_declaration") {
      let nameNode = node.childForFieldName("name");
      if (nameNode) {
        let name = nameNode.text;
        pushSymbol(node, name, name, "function", parentExported);
      }
      return;
    }
    if (node.type === "class_declaration") {
      let cname = node.childForFieldName("name")?.text ?? "AnonymousClass";
      pushSymbol(node, cname, cname, "class", parentExported);
      let bodyNode2 = node.childForFieldName("body");
      if (bodyNode2)
        for (let member of bodyNode2.namedChildren)
          walk(member, cname, parentExported);
      return;
    }
    if (node.type === "method_definition" && className) {
      let nameNode = node.childForFieldName("name");
      if (nameNode) {
        let name = nameNode.text;
        name !== "constructor" && pushSymbol(node, name, `${className}.${name}`, "method", parentExported);
      }
      return;
    }
    if (node.type === "interface_declaration") {
      let nameNode = node.childForFieldName("name");
      nameNode && pushSymbol(node, nameNode.text, nameNode.text, "interface", parentExported);
      return;
    }
    if (node.type === "type_alias_declaration") {
      let nameNode = node.childForFieldName("name");
      nameNode && pushSymbol(node, nameNode.text, nameNode.text, "type", parentExported);
      return;
    }
    if (node.type === "enum_declaration") {
      let nameNode = node.childForFieldName("name");
      nameNode && pushSymbol(node, nameNode.text, nameNode.text, "enum", parentExported);
      return;
    }
    if (node.type === "lexical_declaration" || node.type === "variable_declaration") {
      for (let decl of node.namedChildren)
        if (decl.type === "variable_declarator") {
          let nameNode = decl.childForFieldName("name"), valueNode = decl.childForFieldName("value");
          (nameNode && valueNode && (valueNode.type === "arrow_function" || valueNode.type === "function_expression") || nameNode && valueNode && wrapsMultiLineFunction(valueNode)) && pushSymbol(node, nameNode.text, nameNode.text, "function", parentExported);
        }
      return;
    }
    if (node.type === "expression_statement") {
      let route = inlineRouteName(node.namedChildren[0]);
      if (route) {
        pushSymbol(node, route, route, "function", !1);
        return;
      }
    }
    for (let child of node.namedChildren)
      walk(child, className, !1);
  }
  walk(root);
}
function extractPythonSymbols(root, filePath, lines, out, routerPrefixes) {
  function pushSymbol(outerNode, sigNode, name, qualifiedName, kind) {
    let startLine = outerNode.startPosition.row + 1, endLine = outerNode.endPosition.row + 1, docComment = getLeadingDocComment(lines, outerNode.startPosition.row), body = docComment ? `${docComment}
${outerNode.text}` : outerNode.text, signature = makeSignatureFromNode(sigNode, docComment, "python"), typeStub = makeTypeStubFromNode(sigNode, kind, signature), tokensFull = countTokens(body), skeleton = makeSkeletonFromNode(body, "python", tokensFull), routes = extractRoutesFromText(outerNode.text, routerPrefixes);
    out.push({
      id: `${filePath}::${qualifiedName}:${startLine}`,
      name,
      qualifiedName,
      kind,
      language: "python",
      filePath,
      startLine,
      endLine,
      exported: !name.startsWith("_"),
      docComment,
      body,
      skeleton,
      signature,
      typeStub,
      tokensFull,
      tokensSkeleton: countTokens(skeleton),
      tokensSig: countTokens(signature),
      tokensStub: countTokens(typeStub),
      referencedNames: collectReferencedNames(outerNode, name),
      ...routes.definedRoutes.length > 0 ? { definedRoutes: routes.definedRoutes } : {},
      ...routes.calledRoutes.length > 0 ? { calledRoutes: routes.calledRoutes } : {}
    });
  }
  function walk(node, className) {
    if (node.type === "decorated_definition") {
      let inner = node.childForFieldName("definition") ?? node.namedChildren.find((c) => c.type === "function_definition" || c.type === "class_definition");
      if (inner) {
        if (inner.type === "function_definition") {
          let nameNode = inner.childForFieldName("name");
          if (nameNode) {
            let name = nameNode.text, qualified = className ? `${className}.${name}` : name;
            pushSymbol(node, inner, name, qualified, className ? "method" : "function");
          }
          return;
        }
        if (inner.type === "class_definition") {
          let cname = inner.childForFieldName("name")?.text ?? "AnonymousClass";
          pushSymbol(node, inner, cname, cname, "class");
          let bodyNode2 = inner.childForFieldName("body");
          if (bodyNode2)
            for (let child of bodyNode2.namedChildren)
              walk(child, cname);
          return;
        }
      }
    }
    if (node.type === "function_definition") {
      let nameNode = node.childForFieldName("name");
      if (nameNode) {
        let name = nameNode.text, qualified = className ? `${className}.${name}` : name;
        pushSymbol(node, node, name, qualified, className ? "method" : "function");
      }
      return;
    }
    if (node.type === "class_definition") {
      let cname = node.childForFieldName("name")?.text ?? "AnonymousClass";
      pushSymbol(node, node, cname, cname, "class");
      let bodyNode2 = node.childForFieldName("body");
      if (bodyNode2)
        for (let child of bodyNode2.namedChildren)
          walk(child, cname);
      return;
    }
    for (let child of node.namedChildren)
      walk(child, className);
  }
  walk(root);
}
export {
  AstParser,
  grammarDir,
  joinRoutePrefix
};
