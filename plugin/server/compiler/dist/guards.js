// packages/compiler/dist/guards.js
var VERBS = /^(?:get|post|put|patch|delete|all)$/, NOT_A_GUARD = /^(?:express|cors|helmet|morgan|compression|bodyParser|cookieParser|multer|upload|serveStatic|logger|json|urlencoded|static|csrf|rateLimit|cache)\b|(?:Router|Routes|routes|router)$/;
function guardName(node) {
  if (node.type === "identifier" || node.type === "member_expression" || node.type === "attribute")
    return node.text;
  if (node.type === "call_expression" || node.type === "call") {
    let text = node.text.replace(/\s+/g, " ");
    return text.length <= 80 ? text : node.childForFieldName("function")?.text ?? null;
  }
  return null;
}
var guardNames = (nodes) => nodes.flatMap((n) => n.type === "array" ? n.namedChildren : [n]).flatMap((n) => guardName(n) ?? []).filter((n) => !NOT_A_GUARD.test(n)), quoted = (n) => n?.type === "string" ? n.text.replace(/^[a-z]*["'`]|["'`]$/gi, "") : null;
function readScript(root) {
  let out = { routes: [], uses: [] }, visit = (node) => {
    if (node.type === "call_expression") {
      let fn = node.childForFieldName("function"), args = node.childForFieldName("arguments")?.namedChildren.filter((a) => a.type !== "comment") ?? [];
      if (fn?.type === "member_expression" && args.length > 0) {
        let owner = fn.childForFieldName("object")?.text ?? "", verb = fn.childForFieldName("property")?.text ?? "", path = quoted(args[0]), line = node.startPosition.row + 1;
        if (VERBS.test(verb) && path?.startsWith("/") && args.length > 1)
          out.routes.push({ line, owner, guards: guardNames(args.slice(1, -1)) });
        else if (verb === "use") {
          let rest = path === null ? args : args.slice(1), mounts = path !== null && rest.length > 0;
          out.uses.push({ line, owner, prefix: path ?? "", guards: guardNames(mounts ? rest.slice(0, -1) : rest), mounts });
        }
      }
    }
    node.namedChildren.forEach(visit);
  };
  return visit(root), out;
}
var DEPENDS = /\b(?:Depends|Security)\(\s*([\w.]+(?:\([^()]*\))?)/g;
function readPython(root) {
  let out = { routes: [], uses: [] }, visit = (node) => {
    if (node.type === "decorated_definition") {
      let decorators = node.namedChildren.filter((c) => c.type === "decorator").map((d) => d.text.slice(1).trim()), route = decorators.find((d) => /^\w[\w.]*\.(?:route|get|post|put|patch|delete)\(/.test(d));
      if (route) {
        let params = node.childForFieldName("definition")?.childForFieldName("parameters")?.text ?? "", guards = [
          ...decorators.filter((d) => d !== route && !/\.(?:route|get|post|put|patch|delete)\(/.test(d)),
          ...Array.from(`${params} ${route}`.matchAll(DEPENDS), (m) => m[1])
        ];
        out.routes.push({ line: node.startPosition.row + 1, owner: route.split(".")[0], guards });
      }
    }
    if (node.type === "assignment") {
      let right = node.childForFieldName("right")?.text ?? "";
      if (/^(?:fastapi\.)?(?:APIRouter|FastAPI)\(/.test(right)) {
        let guards = Array.from(right.matchAll(DEPENDS), (m) => m[1]), owner = node.childForFieldName("left")?.text ?? "";
        guards.length > 0 && out.uses.push({ line: node.startPosition.row + 1, owner, prefix: "", guards, mounts: !1 });
      }
    }
    node.namedChildren.forEach(visit);
  };
  return visit(root), out;
}
function readGuards(root, language) {
  return language === "python" ? readPython(root) : language === "typescript" || language === "tsx" || language === "javascript" ? readScript(root) : { routes: [], uses: [] };
}
var under = (path, prefix) => path === prefix || path.startsWith(`${prefix.replace(/\/$/, "")}/`);
function guardsOf(page, files) {
  let route = files.get(page.filePath)?.routes.find((r) => r.line === page.line), found = [];
  for (let [file, { uses }] of files) {
    if (file === page.filePath) {
      let before2 = uses.filter((u) => u.line < page.line && !u.mounts && (!route || u.owner === route.owner));
      found.push(...before2.filter((u) => !u.prefix || under(page.path, u.prefix)).flatMap((u) => u.guards));
      continue;
    }
    let mount = uses.find((u) => u.mounts && u.prefix !== "/" && under(page.path, u.prefix));
    if (!mount)
      continue;
    let before = uses.filter((u) => u.line < mount.line && !u.mounts && u.owner === mount.owner && !u.prefix);
    found.push(...before.flatMap((u) => u.guards), ...mount.guards);
  }
  return [.../* @__PURE__ */ new Set([...found, ...route?.guards ?? []])];
}
export {
  guardsOf,
  readGuards
};
