// packages/compiler/dist/ignore.js
import fs from "node:fs";
import path from "node:path";
var CTXIGNORE_FILENAME = ".ctxignore";
function escapeRegex(str) {
  return str.replace(/[.+^${}()|[\]\\]/g, "\\$&");
}
function globToRegexSource(glob) {
  let out = "", i = 0;
  for (; i < glob.length; ) {
    let ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?", i += 3;
          continue;
        }
        out += ".*", i += 2;
        continue;
      }
      out += "[^/]*", i++;
      continue;
    }
    if (ch === "?") {
      out += "[^/]", i++;
      continue;
    }
    out += escapeRegex(ch), i++;
  }
  return out;
}
function compileRule(line) {
  let cleaned = line.trim().replace(/\\/g, "/");
  if (!cleaned || cleaned.startsWith("#"))
    return null;
  let negated = cleaned.startsWith("!");
  negated && (cleaned = cleaned.slice(1));
  let rooted = cleaned.startsWith("/");
  if (cleaned = cleaned.replace(/^\.\//, "").replace(/^\/+/, ""), !cleaned)
    return null;
  let dirOnly = cleaned.endsWith("/"), body = dirOnly ? cleaned.replace(/\/+$/, "") : cleaned;
  if (!body)
    return null;
  let hasSlash = rooted || body.includes("/"), patternSrc = /[*?]/.test(body) ? globToRegexSource(body) : escapeRegex(body), anchor = hasSlash ? "^" : "(?:^|/)", dirRegex = new RegExp(`${anchor}${patternSrc}(?:/.*)?$`), fileRegex = dirOnly ? new RegExp(`${anchor}${patternSrc}/.+$`) : new RegExp(`${anchor}${patternSrc}(?:/.*)?$`);
  return { raw: line.trim(), dirOnly, negated, dirRegex, fileRegex };
}
function createCtxIgnoreMatcher(content, mtimeMs = null) {
  let rules = [];
  for (let line of content.split(/\r?\n/)) {
    let rule = compileRule(line);
    rule && rules.push(rule);
  }
  return {
    patterns: rules.map((r) => r.raw),
    mtimeMs,
    isIgnored(relPath, isDirectory = !1) {
      if (rules.length === 0)
        return !1;
      let normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "").replace(/\/+$/, "");
      if (!normalized)
        return !1;
      let ignored = !1;
      for (let rule of rules)
        (isDirectory ? rule.dirRegex.test(normalized) : rule.fileRegex.test(normalized)) && (ignored = !rule.negated);
      return ignored;
    }
  };
}
function loadCtxIgnoreSync(repoRoot) {
  let content = "", mtimeMs = null;
  for (let name of [".gitignore", CTXIGNORE_FILENAME]) {
    let file = path.join(path.resolve(repoRoot), name);
    try {
      mtimeMs = (mtimeMs ?? 0) + fs.statSync(file).mtimeMs, content += `${fs.readFileSync(file, "utf-8")}
`;
    } catch {
    }
  }
  return createCtxIgnoreMatcher(content, mtimeMs);
}
async function loadCtxIgnore(repoRoot) {
  return loadCtxIgnoreSync(repoRoot);
}
export {
  CTXIGNORE_FILENAME,
  createCtxIgnoreMatcher,
  loadCtxIgnore,
  loadCtxIgnoreSync
};
