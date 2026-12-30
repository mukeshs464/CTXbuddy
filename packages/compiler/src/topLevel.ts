/**
 * Code of a file that is outside every function and class: constants, settings, exports, the lines
 * that set an app up, and tests. Without it a request about `DELAY_MS` finds only what uses it.
 */
import type Parser from "web-tree-sitter";

type Node = Parser.SyntaxNode;

export interface TopLevelPiece {
  /** The statements, one after another. */
  nodes: Node[];
  name: string;
  isTest?: boolean;
}

export const SETUP_NAME = "setup code";

/** Lines that only name other files, comments, and what cannot stand on its own. */
const NOT_CODE = /import|include|using_|use_declaration|use_clause|package_|namespace|comment|php_tag|text_interpolation|mod_item|attribute|^ERROR$|^[;,]$|^preproc_(?!def)/;
/** A group of setup lines ends here, so that one long script does not become one piece. */
const GROUP_CHARS = 1600;
/** Generated or packed code. */
const MAX_CHARS = 60_000;

const JS_DECLARATION = /^(?:lexical|variable)_declaration$/;
const isRequire = (value: Node | null): boolean => value !== null && /^(?:await\s+import|require)\s*\(\s*["'`][^"'`]*["'`]\s*\)(?:\.\w+)*$/.test(value.text.slice(0, 300));

/** `DELAY_MS` of `const DELAY_MS = 20`, or null when a statement declares nothing or several things. */
function declaredName(node: Node): string | null {
  if (JS_DECLARATION.test(node.type)) {
    const all = node.namedChildren.filter((c) => c.type === "variable_declarator");
    const name = all.length === 1 ? all[0].childForFieldName("name") : null;
    return name?.type === "identifier" ? name.text : null;
  }
  if (node.type === "expression_statement") {
    const set = node.namedChildren[0];
    const left = set?.type === "assignment" || set?.type === "assignment_expression" ? set.childForFieldName("left") : null;
    return left && /^(?:identifier|variable_name)$/.test(left.type) ? left.text.replace(/^\$/, "") : null;
  }
  if (node.type === "assignment") {
    const left = node.childForFieldName("left");
    return left && /^(?:identifier|constant)$/.test(left.type) ? left.text : null;
  }
  if (/^(?:const|static)_item$/.test(node.type)) return node.childForFieldName("name")?.text ?? null;
  if (/^(?:const|var|property)_declaration$/.test(node.type)) {
    const specs = node.namedChildren.filter((c) => /_spec$|^variable_declaration$/.test(c.type));
    if (specs.length > 1) return null;
    return node.descendantsOfType(["identifier", "simple_identifier", "name"])[0]?.text ?? null;
  }
  return null;
}

/** The words in `test("a page is ...", ...)`. */
function testName(node: Node): string | null {
  const call = node.type === "expression_statement" ? node.namedChildren[0] : null;
  if (call?.type !== "call_expression") return null;
  if (!/^(?:test|it|describe)(?:\.\w+)?$/.test(call.childForFieldName("function")?.text ?? "")) return null;
  const first = call.childForFieldName("arguments")?.namedChildren[0];
  return first && /string/.test(first.type) ? `test: ${first.text.slice(1, -1).replace(/\s+/g, " ").slice(0, 70)}` : null;
}

/** The pieces of a file that are outside `taken`, the functions and classes that were found in it. */
export function topLevelPieces(root: Node, taken: ReadonlyArray<{ startLine: number; endLine: number }>): TopLevelPiece[] {
  const out: TopLevelPiece[] = [];
  let group: Node[] = [];
  const close = () => {
    if (group.length > 0) out.push({ nodes: group, name: SETUP_NAME });
    group = [];
  };
  for (const outer of root.namedChildren) {
    if (outer.type === "comment" || outer.type === "line_comment" || outer.type === "block_comment") continue;
    const from = outer.startPosition.row + 1;
    const to = outer.endPosition.row + 1;
    if (taken.some((t) => t.startLine <= to && t.endLine >= from)) {
      close();
      continue;
    }
    // `export const x = 1` is shown with its export, like a function is.
    const node = outer.type === "export_statement" ? outer.childForFieldName("declaration") ?? outer : outer;
    if (NOT_CODE.test(node.type) || outer.childForFieldName("source") || node.endIndex - node.startIndex > MAX_CHARS) continue;
    if (node.type === "expression_statement" && node.namedChildren.length === 1 && /^string/.test(node.namedChildren[0].type)) continue; // a note on the file, "use strict"
    if (JS_DECLARATION.test(node.type) && node.namedChildren.every((d) => d.type !== "variable_declarator" || isRequire(d.childForFieldName("value")))) continue;
    const test = testName(node);
    const name = test ?? declaredName(node);
    if (name) {
      close();
      out.push({ nodes: [node], name, ...(test ? { isTest: true } : {}) });
      continue;
    }
    if (group.length > 0 && node.endIndex - group[0].startIndex > GROUP_CHARS) close();
    group.push(node);
  }
  close();
  return out;
}
