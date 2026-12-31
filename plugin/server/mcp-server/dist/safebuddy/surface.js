// packages/mcp-server/dist/safebuddy/surface.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "./appSession.js";
import { matchesPage } from "./config.js";
var SAFE_METHODS = /* @__PURE__ */ new Set(["GET", "HEAD", "OPTIONS"]);
function plainPath(raw) {
  let p = raw.replace(/<(?:\w+:)?(\w+)>/g, ":$1").replace(/\{(\w+)(?::[^}]*)?\}/g, ":$1").replace(/(:\w+)\([^)]*\)/g, "$1");
  return p.startsWith("/") ? p : `/${p}`;
}
var paramsOf = (path2) => Array.from(path2.matchAll(/:(\w+)/g), (m) => m[1]), DJANGO_SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "python-guard", "django_pages.py");
async function djangoPages(python, dir, root, env) {
  let out = "";
  await runCommand(`${python} "${DJANGO_SCRIPT}" "${root}"`, dir, env, (t) => out += t);
  let line = out.split(/\r?\n/).find((l) => l.startsWith("SAFEBUDDY"));
  if (!line)
    throw new Error(`Django did not give its list of pages:
${out.trim().split(/\r?\n/).slice(-8).join(`
`)}`);
  let found = JSON.parse(line.slice(9));
  return {
    codeRoot: root,
    pages: found.pages.flatMap((p) => p.methods.map((method) => ({ id: `${method} ${p.path}`, method, path: p.path, file: p.file, line: p.line, symbolId: p.name, guards: p.guards, code: p.code }))),
    notes: [
      ...found.outside ? [`${found.outside} pages come from installed packages (such as Django's own admin) and were not attacked.`] : [],
      ...found.odd.length ? [`Not checked, because their address is a pattern SafeBuddy cannot fill in: ${found.odd.join(", ")}`] : []
    ]
  };
}
async function findPages(compiler, cfg, dir, root, env) {
  let django = /^(.*?)\s*\bmanage\.py\b/.exec(cfg.app.command ?? "")?.[1], all = django && fs.existsSync(path.join(dir, "manage.py")) ? await djangoPages(django, dir, root, env) : { pages: await codePages(compiler, dir), codeRoot: dir, notes: [] };
  return { ...all, pages: all.pages.filter((p) => wanted(cfg, p)) };
}
async function codePages(compiler, dir) {
  return (await compiler.listGuardedPages(dir)).filter((p) => p.method !== "ALL").map((p) => {
    let path2 = plainPath(p.path);
    return { id: `${p.method} ${path2}`, method: p.method, path: path2, file: p.filePath, line: p.line, symbolId: p.symbolId, guards: p.guards, code: p.code };
  });
}
function wanted(cfg, page) {
  let hits = (patterns) => patterns.some((p) => matchesPage(p, page.method, page.path));
  return (cfg.only.length === 0 || hits(cfg.only)) && !hits(cfg.skip);
}
export {
  SAFE_METHODS,
  findPages,
  paramsOf,
  plainPath
};
