// packages/mcp-server/dist/safebuddy/code/look.js
import { copyAt } from "../../proofBase.js";
import { connectionFindings } from "./connections.js";
import { filesIn, keyFindings, placesOf, PRACTICE, readText } from "./keys.js";
import { libraryFindings, loads } from "./libraries.js";
var isCodeCause = (cause) => /^(?:leaked-key|old-library):/.test(cause), ofCode = (f) => /^(?:leaked-key|key-in-history|old-library|connection-settings)$/.test(f.check) || f.page.endsWith(", connection");
async function lookAtCode(o) {
  let copy = copyAt(o.repoPath, o.commit);
  try {
    let files = await filesIn(copy.cwd), [keys, libraries] = await Promise.all([
      o.part === "libraries" ? null : keyFindings({ ...o, dir: copy.cwd }),
      o.part === "keys" || !o.askPublicList ? null : libraryFindings({ dir: copy.cwd, files, lookUp: o.lookUp })
    ]);
    return {
      findings: [...keys?.findings ?? [], ...libraries?.findings ?? [], ...o.part ? [] : connectionFindings(copy.cwd, files)],
      keys: keys?.keys ?? [],
      places: placesOf(o.find ?? keys?.keys ?? [], copy.cwd, files),
      files,
      libraries,
      loadedIn: loadedIn(copy.cwd, files, o.findLibraries ?? []),
      notes: [...keys?.notes ?? [], ...libraries?.notes ?? [], ...o.askPublicList || o.part === "keys" ? [] : ["Libraries were not compared with the public list, because that is turned off."]]
    };
  } finally {
    copy.remove();
  }
}
function loadedIn(dir, files, names) {
  let out = /* @__PURE__ */ new Map();
  if (names.length === 0)
    return out;
  for (let file of files.filter((f) => /\.(?:[cm]?[jt]sx?|py|vue|svelte)$/.test(f) && !PRACTICE.test(f))) {
    let text = readText(dir, file) ?? "";
    for (let name of names)
      !out.has(name) && loads([name]).test(text) && out.set(name, file);
  }
  return out;
}
var libraryOf = (f) => f.page.replace(/ \([^()]*\)$/, "");
async function compareCode(o) {
  let part = o.cause.startsWith("leaked-key:") ? "keys" : "libraries", names = part === "libraries" ? [...new Set(o.holes.map(libraryOf))] : [], look = (commit, find) => lookAtCode({ ...o, commit, part, find, findLibraries: names, history: !1 }), old = await look(o.old), file = o.cause.slice(o.cause.indexOf(":") + 1), mine = old.keys.filter((k) => k.file === file && k.sure), now = await look(o.fix, mine), before = old.findings.filter((f) => f.cause === o.cause), after = now.findings.filter((f) => f.cause === o.cause), known = new Set(old.places.map((p) => p.file));
  for (let p of now.places.filter((x) => x.file === file || !known.has(x.file)))
    after.some((f) => f.file === p.file && f.result === "HOLE PROVEN") || after.push({ ...o.holes[0], file: p.file, line: p.line, result: "HOLE PROVEN", reason: `the same key is now in ${p.file}, line ${p.line}` });
  if (part === "libraries") {
    let had = new Set(old.findings.filter((f) => f.result === "HOLE PROVEN").map((f) => f.id));
    after.push(...now.findings.filter((f) => f.cause !== o.cause && f.result === "HOLE PROVEN" && !had.has(f.id) && names.includes(libraryOf(f))));
  }
  let stopped = after.find((f) => f.result === "NOT CHECKED" && f.page.startsWith("all libraries"))?.reason, notKnown = (h) => {
    let name = libraryOf(h);
    if (!now.files.includes(file))
      return `${file} is gone, so nobody knows which versions are installed. Keep it, with newer versions`;
    if (now.libraries?.unknown.has(h.page))
      return "it has no exact version any more, so nobody knows which one is installed";
    let user = now.loadedIn.get(name);
    if (user && !now.libraries?.listed.has(name))
      return `${user} still loads it, but it is no longer listed as a library that the app runs with`;
  };
  for (let h of before.filter((f) => f.result === "HOLE PROVEN" && !after.some((a) => a.id === f.id))) {
    let why = part === "keys" ? void 0 : stopped ?? notKnown(h);
    after.push(why ? { ...h, result: "NOT CHECKED", reason: why } : { ...h, result: "SAFE", reason: part === "keys" ? "the key is no longer in the code, also not backwards, in base64, in hex or cut in two" : "the installed version has no known problem, or the library is gone" });
  }
  return {
    before,
    after,
    notes: part === "keys" ? ["The key is still in the Git history, so everybody with the repository can read it. Only a new key ends that: replace it where it was made, and turn the old one off."] : []
  };
}
export {
  compareCode,
  isCodeCause,
  libraryOf,
  lookAtCode,
  ofCode
};
