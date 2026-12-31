// packages/compiler/dist/routePath.js
function normalizeRoutePath(raw) {
  return ((raw.split("?")[0] ?? raw).replace(/\$\{[^}]+\}/g, ":param").replace(/\{[^}]+\}/g, ":param").replace(/:[a-zA-Z0-9_]+/g, ":param").replace(/\/+$/, "") || "/").toLowerCase();
}
export {
  normalizeRoutePath
};
