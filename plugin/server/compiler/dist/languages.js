// packages/compiler/dist/languages.js
import path from "node:path";
import v8 from "node:v8";
v8.setFlagsFromString("--wasm-tiering-budget=1000000000");
var GRAMMAR_FILES = {
  typescript: "tree-sitter-typescript.wasm",
  tsx: "tree-sitter-tsx.wasm",
  javascript: "tree-sitter-javascript.wasm",
  python: "tree-sitter-python.wasm",
  java: "tree-sitter-java.wasm",
  go: "tree-sitter-go.wasm",
  rust: "tree-sitter-rust.wasm",
  csharp: "tree-sitter-c_sharp.wasm",
  php: "tree-sitter-php.wasm",
  ruby: "tree-sitter-ruby.wasm",
  kotlin: "tree-sitter-kotlin.wasm",
  swift: "tree-sitter-swift.wasm",
  c: "tree-sitter-c.wasm",
  cpp: "tree-sitter-cpp.wasm"
}, EXT_TO_LANG = {
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".js": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".jsx": "javascript",
  ".py": "python",
  ".java": "java",
  ".go": "go",
  ".rs": "rust",
  ".cs": "csharp",
  ".php": "php",
  ".rb": "ruby",
  ".kt": "kotlin",
  ".kts": "kotlin",
  ".swift": "swift",
  ".c": "c",
  ".h": "cpp",
  // C headers parse as C++ too
  ".cpp": "cpp",
  ".cc": "cpp",
  ".cxx": "cpp",
  ".hpp": "cpp",
  ".hh": "cpp"
};
function detectLanguage(filePath) {
  return EXT_TO_LANG[path.extname(filePath).toLowerCase()] ?? null;
}
var HASH_COMMENTS = /* @__PURE__ */ new Set(["python", "ruby", "php", "rust"]), SHARED_FOLDER = /* @__PURE__ */ new Set(["go", "java", "kotlin", "csharp", "swift"]), DECLARATIONS = {
  go: { function_declaration: "function", method_declaration: "method", type_spec: "type", type_alias: "type" },
  rust: {
    function_item: "function",
    struct_item: "class",
    enum_item: "enum",
    trait_item: "interface",
    type_item: "type",
    macro_definition: "function"
  },
  csharp: {
    class_declaration: "class",
    struct_declaration: "class",
    record_declaration: "class",
    record_struct_declaration: "class",
    interface_declaration: "interface",
    enum_declaration: "enum",
    method_declaration: "method",
    constructor_declaration: "method"
  },
  php: {
    function_definition: "function",
    class_declaration: "class",
    trait_declaration: "class",
    interface_declaration: "interface",
    enum_declaration: "enum",
    method_declaration: "method"
  },
  ruby: { class: "class", module: "class", method: "function", singleton_method: "function" },
  kotlin: { function_declaration: "function", class_declaration: "class", object_declaration: "class" },
  swift: { function_declaration: "function", class_declaration: "class", protocol_declaration: "interface" },
  c: { function_definition: "function", struct_specifier: "class", enum_specifier: "enum", type_definition: "type" },
  cpp: {
    function_definition: "function",
    class_specifier: "class",
    struct_specifier: "class",
    enum_specifier: "enum",
    type_definition: "type"
  }
}, hasRules = (language) => language in DECLARATIONS;
function nameNode(node) {
  let named = node.childForFieldName("name");
  if (named)
    return named;
  let d = node.childForFieldName("declarator");
  for (; d; ) {
    let inner = d.childForFieldName("declarator") ?? (d.type === "reference_declarator" ? d.namedChildren[0] : null);
    if (!inner)
      return d;
    d = inner;
  }
  return node.namedChildren.find((c) => c.type === "simple_identifier" || c.type === "type_identifier") ?? null;
}
var firstOf = (node, type) => node?.descendantsOfType(type)[0]?.text ?? "", head = (node) => node.text.split("{", 1)[0];
function isExported(node, name, language) {
  return language === "go" ? new RegExp("^\\p{Lu}", "u").test(name) : language === "rust" ? node.namedChildren.some((c) => c.type === "visibility_modifier") : language === "csharp" ? /\bpublic\b/.test(head(node)) : !/\b(?:private|fileprivate|static)\b/.test(head(node).split(name, 1)[0]);
}
function findDeclarations(root, language) {
  let kinds = DECLARATIONS[language] ?? {}, out = [];
  function walk(node, owner) {
    let kind = kinds[node.type];
    /^(?:struct|enum|class)_specifier$/.test(node.type) && !node.childForFieldName("body") && (kind = void 0);
    let found = kind ? nameNode(node) : null;
    if (!kind || !found) {
      let inner = node.type === "impl_item" ? firstOf(node.childForFieldName("type"), "type_identifier") : owner;
      for (let child of node.namedChildren)
        walk(child, inner);
      return;
    }
    let parts = found.text.replace(/<.*>$/s, "").split("::"), name = parts.pop(), outer = node.type === "method_declaration" && language === "go" ? firstOf(node.childForFieldName("receiver"), "type_identifier") : parts.pop() ?? owner, shown = node;
    if (node.type === "type_spec") {
      let type = node.childForFieldName("type")?.type;
      type === "struct_type" && (kind = "class"), type === "interface_type" && (kind = "interface"), node.parent?.namedChildCount === 1 && (shown = node.parent);
    } else node.type === "type_definition" && /^(?:struct|enum|union)_specifier$/.test(node.childForFieldName("type")?.type ?? "") ? kind = node.childForFieldName("type")?.type === "enum_specifier" ? "enum" : "class" : node.type === "class_declaration" && (language === "kotlin" || language === "swift") && (/\binterface\s/.test(head(node)) && (kind = "interface"), /\benum\s/.test(head(node)) && (kind = "enum"));
    kind === "function" && outer && (kind = "method");
    let qualifiedName = outer ? `${outer}.${name}` : name;
    if (out.push({ node: shown, name, qualifiedName, kind, exported: isExported(node, name, language) }), !(kind === "function" || kind === "method" || node.type === "type_definition"))
      for (let child of node.namedChildren)
        walk(child, name);
  }
  return walk(root, ""), out;
}
function bodyNode(node) {
  return node.childForFieldName("body") ?? node.namedChildren.find((c) => /^(?:function|class|enum_class)_body$/.test(c.type)) ?? null;
}
var CALL = /^(?:call|(?:function_|member_|nullsafe_member_|scoped_)?call_expression|invocation_expression|object_creation_expression)$/, RUBY_BARE_CALL = /^(?:body_statement|then|else|block_body|return|(?:if|unless)_modifier)$/, EVERYWHERE = /* @__PURE__ */ new Set(["new", "init", "default", "main", "from", "into", "clone", "to_string", "toString", "String", "Self", "Object"]), BUILT_IN = new Set("add all and any append apply args as_str bytes chars check clear close collect concat contains copy count create delete each empty end equals exists expect extend filter find first flush format get get_mut has hash index insert is_empty iter join keys last len length let lines load lock log map match max min name next none ok open parse path pop print push put read remove replace reverse run save send set size skip sleep some sort split start starts_with status stop sum take text then to_owned toArray toList trim unwrap update value values var with write".split(" "));
function lastName(node) {
  let parts = node.namedChildren.filter((c) => !/argument|type_param/.test(c.type));
  return parts.length > 0 ? lastName(parts[parts.length - 1]) : node.text;
}
function usedNames(node, ownName) {
  let names = /* @__PURE__ */ new Set();
  function walk(n) {
    if (CALL.test(n.type)) {
      let called = n.childForFieldName("function") ?? n.childForFieldName("method") ?? n.childForFieldName("name") ?? n.childForFieldName("type") ?? n.namedChildren[0];
      called && names.add(lastName(called));
    } else (n.type === "type_identifier" || n.type === "constant" || (n.type === "identifier" || n.type === "name") && (new RegExp("^\\p{Lu}", "u").test(n.text) || RUBY_BARE_CALL.test(n.parent?.type ?? ""))) && names.add(n.text);
    for (let child of n.namedChildren)
      walk(child);
  }
  return walk(node), Array.from(names).filter((n) => n.length > 1 && n !== ownName && !EVERYWHERE.has(n) && /^\w+[?!]?$/.test(n));
}
function findImports(root, language) {
  let types = {
    go: ["import_spec"],
    rust: ["use_declaration", "mod_item"],
    csharp: ["using_directive"],
    php: ["namespace_use_clause"],
    kotlin: ["import_header"],
    ruby: ["call"],
    c: ["preproc_include"],
    cpp: ["preproc_include"]
  };
  return root.descendantsOfType(types[language] ?? []).flatMap((n) => n.type === "mod_item" ? n.childForFieldName("body") ? [] : [n.childForFieldName("name")?.text ?? ""] : n.type === "call" && !/^require(?:_relative)?$/.test(n.childForFieldName("method")?.text ?? "") ? [] : n.type === "import_spec" ? [n.childForFieldName("path")?.text.replace(/["`]/g, "") ?? ""] : [n.text.replace(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:global\s+)?(?:use|using|import|#\s*include|require(?:_relative)?)\s*/, "").replace(/["'<>();]/g, "").trim()]);
}
function moduleNames(specifier, language) {
  if (language === "c" || language === "cpp")
    return [path.posix.basename(specifier).replace(/\.\w+$/, "")];
  let words = specifier.replace(/\s+as\s+\w+/g, "").match(/[\w-]+/g) ?? [];
  return language === "rust" ? words.filter((w) => !/^(?:crate|self|super|std|core)$/.test(w)) : words.slice(language === "kotlin" ? -2 : -1);
}
export {
  BUILT_IN,
  GRAMMAR_FILES,
  HASH_COMMENTS,
  SHARED_FOLDER,
  bodyNode,
  detectLanguage,
  findDeclarations,
  findImports,
  hasRules,
  moduleNames,
  usedNames
};
