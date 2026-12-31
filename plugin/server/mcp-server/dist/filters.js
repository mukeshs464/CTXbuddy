// packages/mcp-server/dist/filters.js
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { BUILT_IN_FILTERS } from "../../compiler/dist/outputCompress.js";
import { storeDir, writeWhole } from "./store.js";
var PROJECT_FILE = ".ctxfilters.yml", userFile = () => path.join(storeDir(), "filters.yml"), trustFile = () => path.join(storeDir(), "trusted.json"), require2 = createRequire(import.meta.url), hash = (text2) => require2("node:crypto").createHash("sha256").update(text2).digest("hex");
function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) ?? {};
  } catch {
    return {};
  }
}
function findProjectFile(dir) {
  for (let at = path.resolve(dir); ; at = path.dirname(at)) {
    let file = path.join(at, PROJECT_FILE);
    if (fs.existsSync(file))
      return file;
    if (at === path.dirname(at) || fs.existsSync(path.join(at, ".git")))
      return null;
  }
}
function filterFiles(dir) {
  let found = [], project = findProjectFile(dir);
  if (project) {
    let text2 = fs.readFileSync(project, "utf-8");
    found.push({ file: project, project: !0, trusted: readJson(trustFile())[fs.realpathSync.native(project)] === hash(text2), text: text2 });
  }
  return fs.existsSync(userFile()) && found.push({ file: userFile(), project: !1, trusted: !0, text: fs.readFileSync(userFile(), "utf-8") }), found;
}
async function setTrust({ file, text: text2 }, trusted) {
  let { [fs.realpathSync.native(file)]: _, ...others } = readJson(trustFile());
  await writeWhole(trustFile(), JSON.stringify(trusted ? { ...others, [fs.realpathSync.native(file)]: hash(text2) } : others, null, 2));
}
async function parseYaml({ file, text: text2 }) {
  let kept = path.join(storeDir(), "cache", `${hash(file).slice(0, 16)}.json`), key = hash(text2), last = readJson(kept);
  if (last.key === key)
    return last.data;
  let { parse } = await import("../../vendor/yaml.js"), data = parse(text2, { logLevel: "error" }) ?? null;
  return await writeWhole(kept, JSON.stringify({ key, data })).catch(() => {
  }), data;
}
function pattern(value, flags = "") {
  if (typeof value != "string" || value === "")
    throw new Error("must be a pattern");
  if (/[\u0000-\u0008\u000b-\u001f]/.test(value))
    throw new Error("must be in single quotes: within double quotes YAML changes \\b and the like");
  let anyCase = /^\/([^]+)\/i$/.exec(value);
  return anyCase ? new RegExp(anyCase[1], `${flags}i`) : new RegExp(value, flags);
}
var listOf = (one) => (value) => (Array.isArray(value) ? value : [value]).map((v) => one(v));
function text(value) {
  if (typeof value != "string")
    throw new Error("must be text");
  return value;
}
function flag(value) {
  if (typeof value != "boolean")
    throw new Error("must be true or false");
  return value;
}
function count(value) {
  if (!Number.isInteger(value) || value < 1)
    throw new Error("must be a whole number above 0");
  return value;
}
function entry(names, read) {
  return (value) => {
    let fields = typeof value == "object" && value !== null ? value : {}, other = Object.keys(fields).find((k) => !names.includes(k));
    if (other || !(names[0] in fields))
      throw new Error(`needs entries with ${names.join(", ")}${other ? `, not "${other}"` : ""}`);
    return read(fields);
  };
}
var FIELDS = {
  command: ["command", pattern],
  except: ["except", pattern],
  raw: ["raw", flag],
  instead: [
    "instead",
    listOf(entry(["pattern", "show", "unless"], (f) => ({ pattern: pattern(f.pattern), show: text(f.show), ..."unless" in f ? { unless: pattern(f.unless) } : {} })))
  ],
  drop: ["drop", listOf(pattern)],
  keep: ["keep", listOf(pattern)],
  headings: ["headings", listOf(pattern)],
  replace: ["replace", listOf(entry(["pattern", "with"], (f) => ({ pattern: pattern(f.pattern, "g"), with: text(f.with) })))],
  max_line: ["maxLine", count],
  head: ["head", count],
  tail: ["tail", count],
  empty: ["empty", text],
  anywhere: ["anywhere", flag],
  quiet: ["quiet", flag],
  wrap: ["wrap", flag],
  tests: ["tests", listOf(entry(["input", "expect"], (f) => ({ input: text(f.input), expect: text(f.expect) })))]
};
function readFilter(name, given, project) {
  if (typeof given != "object" || given === null || Array.isArray(given))
    throw new Error("needs fields such as command and drop");
  let filter = { ...BUILT_IN_FILTERS.find((f) => f.name === name), name, tests: void 0 };
  for (let [field, value] of Object.entries(given)) {
    if (!Object.hasOwn(FIELDS, field))
      throw new Error(`"${field}" is not a field; there are ${Object.keys(FIELDS).join(", ")}`);
    if (field === "wrap" && project)
      throw new Error(`wrap is only for your own file, ${userFile()}`);
    let [key, read] = FIELDS[field];
    try {
      filter[key] = read(value);
    } catch (err) {
      throw new Error(`${field}: ${err.message}`);
    }
  }
  if (!filter.command)
    throw new Error("needs a command pattern");
  return filter;
}
async function parseFilters(source) {
  let result = { filters: [], problems: [] }, all;
  try {
    all = (await parseYaml(source))?.filters;
  } catch (err) {
    return result.problems.push(err.message.split(`
`)[0]), result;
  }
  if (typeof all != "object" || all === null || Array.isArray(all))
    return result.problems.push('has no "filters:" with a name for each filter'), result;
  for (let [name, given] of Object.entries(all))
    try {
      result.filters.push(readFilter(name, given, source.project));
    } catch (err) {
      result.problems.push(`${name}: ${err.message}`);
    }
  return result;
}
async function ownFilters(dir) {
  return (await Promise.all(filterFiles(dir).filter((f) => f.trusted).map(parseFilters))).flatMap((p) => p.filters);
}
export {
  PROJECT_FILE,
  filterFiles,
  ownFilters,
  parseFilters,
  setTrust,
  userFile
};
