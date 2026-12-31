// packages/compiler/dist/edits.js
import fs from "node:fs/promises";
import path from "node:path";
import { detectLanguage } from "./languages.js";
async function inside(root, filePath) {
  let full = path.resolve(root, filePath), within = (dir, file) => {
    let rel = path.relative(dir, file);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel) && !rel.split(path.sep).some((p) => p.toLowerCase() === ".git");
  };
  if (!within(root, full))
    return null;
  let realRoot = await fs.realpath(root);
  for (let at = full; ; at = path.dirname(at)) {
    let real = await fs.realpath(at).catch(() => null);
    if (real)
      return real === realRoot || within(realRoot, real) ? full : null;
    if (at === path.dirname(at))
      return null;
  }
}
var textOf = (file) => fs.readFile(file, "utf-8").catch((e) => {
  if (e.code === "ENOENT")
    return null;
  throw e;
}), count = (text, piece) => text.split(piece).length - 1;
async function changeCode(compiler, repoRoot, edits) {
  let root = path.resolve(repoRoot), before = /* @__PURE__ */ new Map(), written = [], undo = async (error) => {
    for (let [file, text] of before)
      await (text === null ? fs.rm(file, { force: !0 }) : fs.writeFile(file, text, "utf-8"));
    return { ok: !1, error: `${error.replace(/; nothing was (?:written|deleted)$/, "")}; nothing was written` };
  }, keep = async (file) => {
    before.has(file) || before.set(file, await textOf(file));
  }, one = async (e) => {
    if (e.symbol) {
      let found = await compiler.findSymbols(root, e.symbol, e.filePath);
      if (found.length === 0)
        return `symbol not found: ${e.symbol}`;
      if (found.length > 1)
        return `"${e.symbol}" matches ${found.length} symbols; use one of these ids: ${found.slice(0, 6).map((s) => s.id).join(", ")}`;
      let [target] = found;
      if (await keep(path.join(root, target.filePath)), e.position === "delete") {
        let r2 = await compiler.deleteSymbol(root, target);
        return r2.ok && written.push(`${target.filePath} (deleted ${target.qualifiedName})`), r2.ok ? null : r2.error;
      }
      if (!e.code)
        return "code is needed";
      let r = await compiler.editSymbol(root, target, e.code, e.position);
      return r.ok && written.push(`${target.filePath}:${r.startLine}-${r.endLine}`), r.ok ? null : r.error;
    }
    if (!e.filePath)
      return "symbol or filePath is needed";
    if (e.code === void 0)
      return "code is needed";
    let file = await inside(root, e.filePath);
    if (!file)
      return `${e.filePath} is outside the project`;
    await keep(file);
    let now = await textOf(file);
    if (e.find === void 0)
      return now !== null ? `${e.filePath} exists; give find or symbol to change it` : (await fs.mkdir(path.dirname(file), { recursive: !0 }), await fs.writeFile(file, e.code, "utf-8"), written.push(`${e.filePath} (new)`), null);
    if (now === null)
      return `file not found: ${e.filePath}`;
    let eol = now.includes(`\r
`) ? `\r
` : `
`, [find, code] = [e.find, e.code].map((t) => t.replace(/\r?\n/g, eol)), times = find ? count(now, find) : 0;
    if (times !== 1)
      return `the text to find is ${times === 0 ? "not" : `${times} times`} in ${e.filePath}`;
    let at = now.indexOf(find);
    await fs.writeFile(file, now.slice(0, at) + code + now.slice(at + find.length), "utf-8");
    let line = now.slice(0, at).split(`
`).length;
    return written.push(`${e.filePath}:${line}-${line + code.split(`
`).length - 1}`), null;
  };
  try {
    for (let [i, e] of edits.entries()) {
      let error = await one(e);
      if (error)
        return await undo(edits.length > 1 ? `edit ${i + 1}: ${error}` : error);
    }
    for (let [file, old] of before) {
      let language = detectLanguage(file), now = await textOf(file);
      if (!(!language || now === null || now === old) && await compiler.hasSyntaxError(now, language) && (old === null || !await compiler.hasSyntaxError(old, language)))
        return await undo(`${path.relative(root, file).replace(/\\/g, "/")} would not parse`);
    }
  } catch (err) {
    throw await undo(""), err;
  }
  return { ok: !0, written };
}
export {
  changeCode
};
