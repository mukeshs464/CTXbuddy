// packages/compiler/dist/rename.js
var NAME_NODES = /* @__PURE__ */ new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  "shorthand_property_identifier",
  "shorthand_property_identifier_pattern"
]), PARAMETERS = /* @__PURE__ */ new Set([
  "formal_parameters",
  "required_parameter",
  "optional_parameter",
  "rest_pattern",
  "array_pattern",
  "assignment_pattern",
  "catch_clause",
  "for_in_statement",
  "parameters",
  "lambda_parameters",
  "default_parameter",
  "typed_parameter",
  "typed_default_parameter",
  "for_in_clause"
]), DECLARATIONS = /^(?:function_declaration|generator_function_declaration|function_expression|class_declaration|class|type_alias_declaration|interface_declaration|enum_declaration|function_definition|class_definition)$/, isExports = (n) => n?.text === "module.exports" || n?.text === "exports", same = (a, b) => !!(a && b && a.id === b.id);
function patternSource(node) {
  let n = node;
  for (; n && n.type !== "variable_declarator" && n.type !== "assignment_expression"; ) {
    if (/^(?:formal_parameters|required_parameter|statement_block)$/.test(n.type))
      return null;
    n = n.parent;
  }
  return n?.childForFieldName("value") ?? n?.childForFieldName("right") ?? null;
}
var isImported = (value) => !!(value && /^(?:await\s+import|require)\s*\(\s*["'`]\./.test(value.text));
function isExportObject(object) {
  let assignment = object?.parent;
  return assignment?.type === "assignment_expression" && isExports(assignment.childForFieldName("left"));
}
function planFileRename(root, language, name, newName, options) {
  let edits = [], conflict, line = (n) => n.startPosition.row + 1, fail = (n, why) => {
    conflict ??= `line ${line(n)}: ${why}`;
  }, replace = (n, text = newName) => edits.push({ start: n.startIndex, end: n.endIndex, text }), visit = (n) => {
    NAME_NODES.has(n.type) && n.text === newName && fail(n, `"${newName}" is already used`), NAME_NODES.has(n.type) && n.text === name && check(n);
    for (let c of n.namedChildren)
      visit(c);
  }, check = (n) => {
    let parent = n.parent;
    if (n.type === "shorthand_property_identifier")
      return replace(n, isExportObject(parent) ? newName : `${name}: ${newName}`);
    if (n.type === "shorthand_property_identifier_pattern")
      return isImported(patternSource(n)) ? replace(n) : fail(n, `a local variable is also called "${name}"`);
    let attribute = language === "python" && parent.type === "attribute" && same(parent.childForFieldName("attribute"), n);
    if (n.type === "property_identifier" || attribute) {
      if (parent.type === "pair" && same(parent.childForFieldName("key"), n))
        return isExportObject(parent.parent) ? replace(n) : void 0;
      if (parent.type === "pair_pattern")
        return isImported(patternSource(n)) ? replace(n) : void 0;
      let object = parent.childForFieldName("object");
      (isExports(object) || object && options.modules.has(object.text)) && replace(n);
      return;
    }
    if (language === "python" && parent.type === "keyword_argument" && same(parent.childForFieldName("name"), n))
      return;
    if ((parent.type === "variable_declarator" && same(parent.childForFieldName("name"), n) && !isImported(parent.childForFieldName("value")) || parent.type === "assignment" && same(parent.childForFieldName("left"), n) || DECLARATIONS.test(parent.type) && same(parent.childForFieldName("name"), n)) && line(n) !== options.definitionLine)
      return fail(n, `another "${name}" is declared here`);
    if (PARAMETERS.has(parent.type) && !same(parent.childForFieldName("value") ?? parent.childForFieldName("right"), n) || parent.type === "arrow_function" && same(parent.childForFieldName("parameter"), n))
      return fail(n, `a parameter or loop variable is also called "${name}"`);
    replace(n);
  };
  return visit(root), { edits: edits.sort((a, b) => a.start - b.start), ...conflict ? { conflict } : {} };
}
function applyEdits(source, edits) {
  let out = "", at = 0;
  for (let e of edits)
    out += source.slice(at, e.start) + e.text, at = e.end;
  return out + source.slice(at);
}
export {
  applyEdits,
  planFileRename
};
