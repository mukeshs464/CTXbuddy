// packages/compiler/dist/topLevel.js
var SETUP_NAME = "setup code", NOT_CODE = /import|include|using_|use_declaration|use_clause|package_|namespace|comment|php_tag|text_interpolation|mod_item|attribute|^ERROR$|^[;,]$|^preproc_(?!def)/;
var JS_DECLARATION = /^(?:lexical|variable)_declaration$/, isRequire = (value) => value !== null && /^(?:await\s+import|require)\s*\(\s*["'`][^"'`]*["'`]\s*\)(?:\.\w+)*$/.test(value.text.slice(0, 300));
function declaredName(node) {
  if (JS_DECLARATION.test(node.type)) {
    let all = node.namedChildren.filter((c) => c.type === "variable_declarator"), name = all.length === 1 ? all[0].childForFieldName("name") : null;
    return name?.type === "identifier" ? name.text : null;
  }
  if (node.type === "expression_statement") {
    let set = node.namedChildren[0], left = set?.type === "assignment" || set?.type === "assignment_expression" ? set.childForFieldName("left") : null;
    return left && /^(?:identifier|variable_name)$/.test(left.type) ? left.text.replace(/^\$/, "") : null;
  }
  if (node.type === "assignment") {
    let left = node.childForFieldName("left");
    return left && /^(?:identifier|constant)$/.test(left.type) ? left.text : null;
  }
  return /^(?:const|static)_item$/.test(node.type) ? node.childForFieldName("name")?.text ?? null : /^(?:const|var|property)_declaration$/.test(node.type) ? node.namedChildren.filter((c) => /_spec$|^variable_declaration$/.test(c.type)).length > 1 ? null : node.descendantsOfType(["identifier", "simple_identifier", "name"])[0]?.text ?? null : null;
}
function testName(node) {
  let call = node.type === "expression_statement" ? node.namedChildren[0] : null;
  if (call?.type !== "call_expression" || !/^(?:test|it|describe)(?:\.\w+)?$/.test(call.childForFieldName("function")?.text ?? ""))
    return null;
  let first = call.childForFieldName("arguments")?.namedChildren[0];
  return first && /string/.test(first.type) ? `test: ${first.text.slice(1, -1).replace(/\s+/g, " ").slice(0, 70)}` : null;
}
function topLevelPieces(root, taken) {
  let out = [], group = [], close = () => {
    group.length > 0 && out.push({ nodes: group, name: SETUP_NAME }), group = [];
  };
  for (let outer of root.namedChildren) {
    if (outer.type === "comment" || outer.type === "line_comment" || outer.type === "block_comment")
      continue;
    let from = outer.startPosition.row + 1, to = outer.endPosition.row + 1;
    if (taken.some((t) => t.startLine <= to && t.endLine >= from)) {
      close();
      continue;
    }
    let node = outer.type === "export_statement" ? outer.childForFieldName("declaration") ?? outer : outer;
    if (NOT_CODE.test(node.type) || outer.childForFieldName("source") || node.endIndex - node.startIndex > 6e4 || node.type === "expression_statement" && node.namedChildren.length === 1 && /^string/.test(node.namedChildren[0].type) || JS_DECLARATION.test(node.type) && node.namedChildren.every((d) => d.type !== "variable_declarator" || isRequire(d.childForFieldName("value"))))
      continue;
    let test = testName(node), name = test ?? declaredName(node);
    if (name) {
      close(), out.push({ nodes: [node], name, ...test ? { isTest: !0 } : {} });
      continue;
    }
    group.length > 0 && node.endIndex - group[0].startIndex > 1600 && close(), group.push(node);
  }
  return close(), out;
}
export {
  SETUP_NAME,
  topLevelPieces
};
