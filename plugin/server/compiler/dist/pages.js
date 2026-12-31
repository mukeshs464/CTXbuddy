// packages/compiler/dist/pages.js
import { normalizeRoutePath } from "./routePath.js";
var VERB_CALL = /\.(get|post|put|patch|delete|route)\(\s*["'](\/[^"']*)["']([^\n]*)/gi, JAVA_MAPPING = /@(Get|Post|Put|Patch|Delete)Mapping\b(?:\s*\((?:\s*(?:value|path)\s*=)?\s*"([^"]*)")?/;
function declared(symbol) {
  if (symbol.language === "java") {
    let m = JAVA_MAPPING.exec(symbol.body);
    return m ? [[m[1].toUpperCase(), m[2] ?? ""]] : [];
  }
  return Array.from(symbol.body.matchAll(VERB_CALL), ([, verb, route, rest]) => [(verb.toLowerCase() === "route" ? /methods\s*=\s*\[\s*["'](\w+)/.exec(rest)?.[1] ?? "get" : verb).toUpperCase(), route]);
}
function listPages(symbols) {
  let pages = /* @__PURE__ */ new Map();
  for (let s of symbols)
    if (!(!s.definedRoutes?.length || /(?:^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\.\w+$/.test(s.filePath)))
      for (let [method, raw] of declared(s)) {
        let own = normalizeRoutePath(raw), tail = own === "/" ? "" : own, longest = s.definedRoutes.filter((d) => d === own || d.endsWith(tail)).sort((a, b) => b.length - a.length)[0];
        if (!longest)
          continue;
        let full = `${longest === own ? "" : longest.slice(0, longest.length - tail.length)}${raw}`.replace(/(?<=.)\/+$/, "") || "/", key = `${method} ${full}`, old = pages.get(key);
        old && old.symbolId !== s.id && s.kind !== "function" || pages.set(key, { method, path: full, filePath: s.filePath, line: s.startLine, symbolId: s.id });
      }
  return Array.from(pages.values()).sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}
var LOOPS = /* @__PURE__ */ new Set([
  "for_statement",
  "for_in_statement",
  "enhanced_for_statement",
  "while_statement",
  "do_statement",
  "list_comprehension"
]), LOOP_METHODS = /^(?:map|forEach|flatMap|for_each)$/, READS_DATA = /^(?:find|fetch|load|query|select|execute|read|search|count|get\w|all$|one$|run$)/i, DATA_OWNER = /(?:db|database|repo|repository|dao|client|conn|connection|cursor|session|stmt|statement|pool|prisma|model|store|template|mapper)$/i;
function callee(call) {
  if (call.type === "method_invocation")
    return {
      owner: call.childForFieldName("object")?.text ?? "",
      name: call.childForFieldName("name")?.text ?? ""
    };
  let fn = call.childForFieldName("function");
  if (!fn)
    return null;
  let at = fn.text.lastIndexOf(".");
  return { owner: at < 0 ? "" : fn.text.slice(0, at), name: fn.text.slice(at + 1) };
}
var isCall = (n) => n.type === "call_expression" || n.type === "call" || n.type === "method_invocation";
function loopedCalls(root, language) {
  let out = [], visit = (node, inLoop) => {
    let loop = inLoop || LOOPS.has(node.type);
    if (isCall(node)) {
      let c = callee(node);
      if (c && inLoop) {
        let awaited = node.parent?.type === "await_expression" || language === "python" && node.parent?.type === "await", reads = READS_DATA.test(c.name) && DATA_OWNER.test(c.owner);
        (awaited && !/^Promise$/.test(c.owner) || reads) && out.push({
          call: c.owner ? `${c.owner}.${c.name}` : c.name,
          name: c.name,
          line: node.startPosition.row + 1
        });
      }
      if (c && LOOP_METHODS.test(c.name)) {
        let args = node.childForFieldName("arguments");
        for (let child of node.namedChildren)
          visit(child, loop || child.id === args?.id);
        return;
      }
    }
    for (let child of node.namedChildren)
      visit(child, loop);
  };
  visit(root, !1);
  let seen = /* @__PURE__ */ new Set();
  return out.filter((c) => {
    let key = `${c.line}:${c.call}`;
    return !seen.has(key) && !!seen.add(key);
  });
}
export {
  listPages,
  loopedCalls
};
