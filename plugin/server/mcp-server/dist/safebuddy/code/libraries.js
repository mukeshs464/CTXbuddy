// packages/mcp-server/dist/safebuddy/code/libraries.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "../../../../vendor/yaml.js";
import { projectFinding } from "../checks/check.js";
import { atOnce } from "../pool.js";
import { PRACTICE, readText } from "./keys.js";
import { findProgram, runProgram } from "./programs.js";
var keyOf = (l) => `${l.ecosystem} ${l.name}@${l.version}`, obj = (v) => typeof v == "object" && v !== null && !Array.isArray(v) ? v : {}, text = (v) => typeof v == "string" ? v : "", EXACT = /^\d+(?:\.\d+)+[\w.+-]*$/, pythonName = (n) => n.toLowerCase().replace(/[-_.]+/g, "-");
function npmLock(raw) {
  let root = obj(JSON.parse(raw)), packages = obj(root.packages);
  if (Object.keys(packages).length === 0) {
    let out = [], walk = (deps) => {
      for (let [name, value] of Object.entries(deps)) {
        let d = obj(value);
        EXACT.test(text(d.version)) && isPublic(d.resolved) && out.push({ ecosystem: "npm", name, version: text(d.version), dev: d.dev === !0, neededBy: [] }), walk(obj(d.dependencies));
      }
    };
    return walk(obj(root.dependencies)), out;
  }
  let nameAt = (at) => at.slice(at.lastIndexOf("node_modules/") + 13), needs = /* @__PURE__ */ new Map(), direct = /* @__PURE__ */ new Set();
  for (let [at, value] of Object.entries(packages)) {
    let wanted = ["dependencies", "optionalDependencies", ...at.includes("node_modules/") ? [] : ["devDependencies"]].flatMap((k) => Object.keys(obj(obj(value)[k])));
    if (!at.includes("node_modules/"))
      wanted.forEach((w) => direct.add(w));
    else
      for (let w of wanted)
        needs.set(w, (needs.get(w) ?? /* @__PURE__ */ new Set()).add(nameAt(at)));
  }
  let neededBy = (name) => {
    if (direct.has(name))
      return [];
    let seen = /* @__PURE__ */ new Set([name]);
    for (let next of seen)
      if (!direct.has(next))
        for (let by of needs.get(next) ?? [])
          seen.add(by);
    return [...seen].filter((n) => direct.has(n));
  };
  return Object.entries(packages).flatMap(([at, value]) => {
    let p = obj(value);
    return !at.includes("node_modules/") || p.link === !0 || !EXACT.test(text(p.version)) || !isPublic(p.resolved) ? [] : [{ ecosystem: "npm", name: text(p.name) || nameAt(at), version: text(p.version), dev: p.dev === !0 || p.devOptional === !0, neededBy: neededBy(nameAt(at)) }];
  });
}
var isPublic = (resolved) => resolved === void 0 || /^https:\/\/registry\.(?:npmjs\.org|yarnpkg\.com)\//.test(text(resolved));
function covers(lock, raw, folder) {
  if (folder === "")
    return !0;
  try {
    if (/\.json$/.test(lock))
      return folder in obj(obj(JSON.parse(raw)).packages);
    if (/pnpm-lock/.test(lock))
      return folder in obj(obj(parse(raw)).importers);
  } catch {
    return !1;
  }
  return !0;
}
function yarnLock(raw) {
  return raw.split(/\n(?=\S)/).flatMap((block) => {
    let name = /^"?(@?[^@"\s]+)@/.exec(block)?.[1], version = /^\s+version:?\s+"?([^"\s]+)/m.exec(block)?.[1] ?? "", from = /^\s+(?:resolved|resolution):?\s+"([^"]+)"/m.exec(block)?.[1], open = from === void 0 || isPublic(from) || from.includes("@npm:");
    return name && EXACT.test(version) && open ? [{ ecosystem: "npm", name, version, dev: !1, neededBy: [] }] : [];
  });
}
function pnpmLock(raw) {
  return Object.entries(obj(obj(parse(raw)).packages)).flatMap(([at, value]) => {
    let m = /^\/?(@?[^@]+?)[@/](\d[^(_]*)/.exec(at);
    return m && EXACT.test(m[2]) && !obj(obj(value).resolution).tarball ? [{ ecosystem: "npm", name: m[1], version: m[2], dev: obj(value).dev === !0, neededBy: [] }] : [];
  });
}
function packageJson(raw) {
  let root = obj(JSON.parse(raw));
  return ["dependencies", "devDependencies"].flatMap((k) => Object.entries(obj(root[k])).flatMap(([name, v]) => EXACT.test(text(v)) ? [{ ecosystem: "npm", name, version: text(v), dev: k === "devDependencies", neededBy: [] }] : []));
}
var pip = (name, version, dev = !1) => ({ ecosystem: "PyPI", name: pythonName(name), version, dev, neededBy: [] });
function requirements(raw, file) {
  let dev = /dev|test|lint|docs?|ci/i.test(path.basename(file, ".txt").replace(/^requirements/, ""));
  return raw.split(/\r?\n/).flatMap((line) => {
    let m = /^\s*([\w.-]+)\s*(?:\[[^\]]*\])?\s*===?\s*([\w.+!-]+)/.exec(line);
    return m && EXACT.test(m[2]) ? [pip(m[1], m[2], dev)] : [];
  });
}
var looseRequirements = (raw) => raw.split(/\r?\n/).flatMap((line) => {
  let m = /^\s*([A-Za-z][\w.-]*)\s*(?:\[[^\]]*\])?\s*(.*)$/.exec(line.replace(/\s#.*$/, ""));
  return m && !/^===?\s*\d/.test(m[2]) && !/[\\/]|:\/\//.test(line) ? [m[1]] : [];
});
function pythonLock(raw) {
  return raw.split(/^\[\[package\]\]\s*$/m).slice(1).flatMap((block) => {
    let get = (k) => new RegExp(`^${k}\\s*=\\s*"([^"]+)"`, "m").exec(block)?.[1], source = /^source\s*=\s*\{([^}]*)\}/m.exec(block)?.[1] ?? /\[package\.source\]([\s\S]*)/.exec(block)?.[1];
    if (source && !source.includes("https://pypi.org/"))
      return [];
    let groups = /^groups\s*=\s*\[([^\]]*)\]/m.exec(block)?.[1], dev = get("category") === "dev" || groups !== void 0 && !groups.includes('"main"'), [name, version] = [get("name"), get("version")];
    return name && version && EXACT.test(version) ? [pip(name, version, dev)] : [];
  });
}
function pipfileLock(raw) {
  let root = obj(JSON.parse(raw));
  return ["default", "develop"].flatMap((k) => Object.entries(obj(root[k])).flatMap(([name, v]) => {
    let version = text(obj(v).version).replace(/^==/, "");
    return EXACT.test(version) ? [pip(name, version, k === "develop")] : [];
  }));
}
var READERS = [
  [/^(?:package-lock|npm-shrinkwrap)\.json$/, npmLock],
  [/^yarn\.lock$/, yarnLock],
  [/^pnpm-lock\.yaml$/, pnpmLock],
  [/^requirements[\w.-]*\.txt$/, requirements],
  [/^(?:poetry|uv)\.lock$/, pythonLock],
  [/^Pipfile\.lock$/, pipfileLock]
], OTHERS = /^(?:pom\.xml|gradle\.lockfile|go\.mod|Cargo\.lock|Gemfile\.lock|composer\.lock)$/, isList = (file) => [...READERS.map(([name]) => name), OTHERS].some((name) => name.test(path.posix.basename(file))), MAX_LOCK_BYTES = 3e7;
async function otherLanguage(dir, file) {
  let program = findProgram("osv-scanner");
  if (!program)
    return null;
  let temp = fs.mkdtempSync(path.join(os.tmpdir(), "safebuddy-osv-"));
  try {
    let config = path.join(temp, "none.toml");
    fs.writeFileSync(config, "");
    let done = await runProgram(program, ["scan", "source", "--lockfile", path.join(dir, file), "--all-packages", "--no-resolve", "--config", config, "--format", "json", "--verbosity", "error"], temp), results = done && done.out ? obj(JSON.parse(done.out)).results : void 0;
    return results ? results.flatMap((r) => r.packages ?? []).flatMap((p) => {
      let { name, version, ecosystem } = obj(p.package), groups = Array.isArray(p.dependency_groups) ? p.dependency_groups.map(String) : [];
      return text(name) && text(version) ? [{ ecosystem: text(ecosystem), name: text(name), version: text(version), dev: groups.length > 0 && groups.every((g) => /dev|test/i.test(g)), neededBy: [] }] : [];
    }) : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(temp, { recursive: !0, force: !0 });
  }
}
function compareVersions(a, b) {
  let read = (v) => {
    let [, numbers, rest] = /^v?(\d+(?:\.\d+)*)(.*)$/.exec(v.split("+")[0]) ?? ["", "0", v];
    return { numbers: numbers.split(".").map(Number), rest };
  }, [x, y] = [read(a), read(b)];
  for (let i = 0; i < Math.max(x.numbers.length, y.numbers.length); i++) {
    let d = (x.numbers[i] ?? 0) - (y.numbers[i] ?? 0);
    if (d !== 0)
      return d;
  }
  if (x.rest === y.rest)
    return 0;
  let early = (r) => r === "" ? 1 : /^\.?post/.test(r) ? 2 : 0;
  return early(x.rest) - early(y.rest) || x.rest.localeCompare(y.rest, "en", { numeric: !0 });
}
function fixedAfter(vuln, l) {
  let same = (n) => l.ecosystem === "PyPI" ? pythonName(text(n)) === l.name : text(n) === l.name;
  for (let affected of vuln.affected ?? [])
    if (same(obj(affected.package).name))
      for (let range of affected.ranges ?? []) {
        if (range.type === "GIT")
          continue;
        let since;
        for (let event of range.events ?? [])
          if (event.introduced !== void 0)
            since = text(event.introduced);
          else if (event.fixed !== void 0 && since !== void 0) {
            let fixed = text(event.fixed);
            if ((since === "0" || compareVersions(since, l.version) <= 0) && compareVersions(l.version, fixed) < 0)
              return fixed;
            since = void 0;
          }
      }
}
var OSV = "https://api.osv.dev/v1", RATING = { CRITICAL: "high", HIGH: "high", MODERATE: "medium", MEDIUM: "medium", LOW: "low" };
async function ask(url, body) {
  let res = await fetch(url, { signal: AbortSignal.timeout(2e4), ...body === void 0 ? {} : { method: "POST", body: JSON.stringify(body) } });
  if (!res.ok)
    throw new Error(`osv.dev answered with status ${res.status}`);
  return obj(await res.json());
}
var askOsv = async (libraries) => {
  let out = /* @__PURE__ */ new Map(), idsOf = /* @__PURE__ */ new Map();
  for (let i = 0; i < libraries.length; i += 500) {
    let part = libraries.slice(i, i + 500), { results } = await ask(`${OSV}/querybatch`, { queries: part.map((l) => ({ package: { ecosystem: l.ecosystem, name: l.name }, version: l.version })) });
    if (!Array.isArray(results) || results.length !== part.length)
      throw new Error("osv.dev gave an answer that could not be read");
    part.forEach((l, k) => {
      let ids = (obj(results[k]).vulns ?? []).map((v) => text(v.id));
      ids.length > 0 && idsOf.set(l, ids);
    });
  }
  let all = [...new Set([...idsOf.values()].flat())], details = new Map((await atOnce(all, (id) => ask(`${OSV}/vulns/${encodeURIComponent(id)}`))).map((v) => [text(v.id), v]));
  for (let [l, ids] of idsOf) {
    let known = /* @__PURE__ */ new Set(), problems = [];
    for (let v of ids.map((id) => details.get(id) ?? {}).sort((x, y) => Number(text(y.id).startsWith("GHSA")) - Number(text(x.id).startsWith("GHSA")))) {
      let names = [text(v.id), ...v.aliases ?? []];
      if (v.withdrawn || !names[0] || names.some((n) => known.has(n)))
        continue;
      names.forEach((n) => known.add(n));
      let rating = names[0].startsWith("MAL-") ? "high" : RATING[text(obj(v.database_specific).severity).toUpperCase()] ?? "medium";
      problems.push({ id: names[0], severity: rating, summary: (text(v.summary) || text(v.details)).replace(/\s+/g, " ").slice(0, 120), fixedIn: fixedAfter(v, l) });
    }
    problems.length > 0 && out.set(keyOf(l), problems);
  }
  return out;
}, ASVS = "15.2.1", CHECK = "old-library", RANK = ["low", "medium", "high"], worst = (all) => RANK[Math.max(0, ...all.map((s) => RANK.indexOf(s)))], loads = (names) => new RegExp(`(?:\\bfrom|\\bimport|\\brequire(?:\\.resolve)?\\()\\s*\\(?["'\`]?(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/[-_]/g, "[-_]")).join("|")})(?![\\w-])`, "i");
async function libraryFindings(o) {
  let findings = [], unknown = /* @__PURE__ */ new Set(), listed = /* @__PURE__ */ new Set(), add = (file, name, f) => findings.push(projectFinding({ check: CHECK, asvs: ASVS, place: `${name} (${file})`, file, cause: `${CHECK}:${file}`, ...f })), lists = /* @__PURE__ */ new Map(), locked = { npm: /* @__PURE__ */ new Map(), python: /* @__PURE__ */ new Set() }, files = o.files.filter((f) => !PRACTICE.test(f)), skipped = o.files.filter((f) => PRACTICE.test(f) && isList(f)).length, notes = skipped > 0 ? [`${skipped} lists of libraries in test and example folders were not looked at.`] : [];
  for (let file of files) {
    let base = path.posix.basename(file), reader = READERS.find(([name]) => name.test(base))?.[1];
    if (!reader && !OTHERS.test(base))
      continue;
    let folder = path.posix.dirname(file);
    /^(?:package|npm|yarn|pnpm)/.test(base) && locked.npm.set(folder, file);
    try {
      let raw = readText(o.dir, file, MAX_LOCK_BYTES) ?? "", libraries = reader ? reader(raw, file) : await otherLanguage(o.dir, file), loose = /^requirements/.test(base) ? looseRequirements(raw) : [];
      for (let name of loose)
        unknown.add(`${pythonName(name)} (${file})`);
      loose.length > 0 && add(file, "libraries without an exact version", { result: "NOT CHECKED", reason: `${loose.length} have none: ${loose.slice(0, 8).join(", ")}. Everybody who installs may get another one; write the versions with pip freeze` }), libraries === null ? add(file, "all libraries", { result: "NOT CHECKED", reason: "only OSV-Scanner can read this file, and it is not on this computer or could not read it" }) : libraries.length > 0 && (lists.set(file, libraries), libraries.some((l) => l.ecosystem === "PyPI") && locked.python.add(folder));
    } catch {
      add(file, "all libraries", { result: "NOT CHECKED", reason: "the file could not be read" });
    }
  }
  for (let file of files.filter((f) => /^(?:pyproject\.toml|setup\.py)$/.test(path.posix.basename(f))))
    locked.python.has(path.posix.dirname(file)) || add(file, "Python libraries", { result: "NOT CHECKED", reason: "no file here lists the exact versions; write one, for example with pip freeze > requirements.txt" });
  for (let file of files.filter((f) => path.posix.basename(f) === "package.json")) {
    let folder = path.posix.dirname(file), above = folder;
    for (; !locked.npm.has(above) && above !== "."; )
      above = path.posix.dirname(above);
    let lock = locked.npm.get(above);
    if (!(lock && covers(lock, readText(o.dir, lock, MAX_LOCK_BYTES) ?? "", path.posix.relative(above, folder))))
      try {
        let raw = readText(o.dir, file) ?? "{}", exact = packageJson(raw);
        exact.length > 0 && lists.set(file, exact);
        let all = Object.keys(obj(obj(JSON.parse(raw)).dependencies)), open = all.filter((name) => !exact.some((l) => l.name === name));
        for (let name of open)
          unknown.add(`${name} (${file})`);
        open.length > 0 && add(file, "libraries without an exact version", { result: "NOT CHECKED", reason: `${open.length} of ${all.length} have none, because there is no lock file: ${open.slice(0, 8).join(", ")}. Everybody who installs may get another one, so commit package-lock.json` });
      } catch {
        add(file, "all libraries", { result: "NOT CHECKED", reason: "the file could not be read" });
      }
  }
  if (lists.size === 0)
    return findings.length === 0 && add("the project", "all libraries", { result: "DOESN'T APPLY", reason: "no file that lists libraries was found" }), { findings, notes, unknown, listed };
  for (let l of [...lists.values()].flat())
    l.dev || listed.add(l.name);
  let unique = new Map([...lists.values()].flat().map((l) => [keyOf(l), l])), problems;
  try {
    problems = await (o.lookUp ?? askOsv)([...unique.values()]);
  } catch (e) {
    for (let file of lists.keys())
      add(file, "all libraries", { result: "NOT CHECKED", reason: `the public list could not be asked: ${e.message}` });
    return { findings, notes, unknown, listed };
  }
  for (let [file, libraries] of lists) {
    let byName = /* @__PURE__ */ new Map();
    for (let l of libraries)
      problems.has(keyOf(l)) && byName.set(l.name, [...byName.get(l.name) ?? [], l]);
    let onlyDev = [];
    for (let [name, versions] of byName) {
      let used = versions.filter((l) => !l.dev);
      if (used.length === 0) {
        onlyDev.push(name);
        continue;
      }
      let found = used.flatMap((l) => problems.get(keyOf(l)) ?? []), known = [...new Map(found.map((p) => [p.id, p])).values()].sort((a, b) => RANK.indexOf(b.severity) - RANK.indexOf(a.severity)), fixes = found.flatMap((p) => p.fixedIn ?? []).sort(compareVersions), installed = [...new Set(used.map((l) => l.version))].join(" and "), by = [...new Set(used.flatMap((l) => l.neededBy))], what = `version ${installed} has ${known.length} known problem${known.length > 1 ? "s" : ""}, the worst is ${known[0].id}: ${known[0].summary}`, pulled = by.length ? `. It is needed by ${by.slice(0, 3).join(", ")}` : "", open = known.filter((p) => !p.fixedIn).length;
      add(file, name, {
        result: fixes.length > 0 ? "HOLE PROVEN" : "POSSIBLE",
        severity: known[0].severity,
        reason: fixes.length > 0 ? `${what}. Fixed in ${fixes.at(-1)}${open ? `, except ${open} without a fix` : ""}${pulled}` : `${what}. There is no fixed version yet, so look for another library or whether the app uses that part${pulled}`
      });
    }
    onlyDev.length > 0 && add(file, "libraries for development", {
      result: "POSSIBLE",
      severity: "low",
      reason: `${onlyDev.length} with known problems, but used only for development: ${onlyDev.slice(0, 8).join(", ")}${onlyDev.length > 8 ? " and more" : ""}`
    });
    let own = libraries.filter((l) => !l.dev).length;
    own > 0 && onlyDev.length === byName.size && add(file, "libraries of the app", { result: "SAFE", reason: `${own} versions, none with a known problem` });
  }
  return { findings, unknown, listed, notes: [...notes, `Names and versions of public libraries (${unique.size}) were compared with osv.dev, and nothing else was sent. A known problem in a library does not say whether this app can be attacked through it.`] };
}
export {
  askOsv,
  compareVersions,
  fixedAfter,
  keyOf,
  libraryFindings,
  loads,
  worst
};
