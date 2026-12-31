// packages/mcp-server/dist/safebuddy/code/keys.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { projectFinding } from "../checks/check.js";
import { DATABASE, insideJwt, JWT, KEYS } from "../hide.js";
import { findProgram, runProgram } from "./programs.js";
var NAMED = /(?:secret|token|passw(?:or)?d|api_?key|private_?key|access_?key)\w*["']?\s*(?:=>|:=|[:=])\s*["'`]([^"'`\s]{12,})["'`]/gi, PASSWORD = /\b\w*(?:passw(?:or)?d|passwd|pwd)["']?\s*(?:=>|:=|[:=])\s*["'`]([^"'`\s]{8,})["'`]/gi, SETTING = /^\s*(?:export\s+)?\w*(?:SECRET|TOKEN|PASSW|API_?KEY|PRIVATE_?KEY|ACCESS_?KEY)\w*\s*=\s*["']?([^\s"'#]{6,})/gim, ADDRESS = /:\/\/|^\/|^[\w.-]+\.[a-z]{2,5}$/i, NOT_REAL = /^[$<{%]|\$\{|\{\{|x{4,}|\*{3,}|\.{3}|example|sample|change[-_ ]?me|your[-_ ]?|placeholder|dummy|insert|replace|123456|abcdef|^(.)\1+$/i, PRACTICE = /(?:^|\/)(?:tests?|__tests__|specs?|e2e|fixtures?|testdata|mocks?|examples?|samples?|docs?|demos?|sandbox|seeds?)\/|\.(?:test|spec)\.\w+$|(?:^|\/)(?:test_|seed)[^/]*$|\.(?:md|rst|adoc|example|sample|template|dist)$/i, SETTINGS_FILE = /(?:^|\/)\.env(?:\.[\w-]+)?$/i, LOOKS_SECRET = "a text that looks like a secret", DATABASE_PASSWORD = "a database password", WEAK = /* @__PURE__ */ new Set([LOOKS_SECRET, DATABASE_PASSWORD]), NOT_OURS = /(?:^|\/)(?:node_modules|vendor|bower_components|\.yarn)\//, NOISY = /\.min\.\w+$|\.(?:map|svg|lock|sum|css)$|(?:^|\/)(?:package-lock|npm-shrinkwrap)\.json$/i, MAX_BYTES = 1e6;
function looksRandom(s) {
  if (!/\d/.test(s) || !/[a-z]/i.test(s))
    return !1;
  let counts = /* @__PURE__ */ new Map();
  for (let c of s)
    counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts.values()].reduce((sum, n) => sum - n / s.length * Math.log2(n / s.length), 0) >= 3.3;
}
function keysIn(file, text, formOnly = !1) {
  let out = [], practice = PRACTICE.test(file), add = (kind, value, at, sure) => {
    NOT_REAL.test(value) || out.some((k) => k.value.includes(value) || value.includes(k.value)) || practice && WEAK.has(kind) || out.push({ file, line: text.slice(0, at).split(`
`).length, kind, sure: sure && !practice, value });
  };
  for (let { kind, form, sure } of KEYS)
    for (let m of text.matchAll(form))
      add(kind, m[0], m.index, sure !== !1);
  for (let m of text.matchAll(DATABASE))
    add(DATABASE_PASSWORD, m[1], m.index, m[2].includes(".") && !/^127\./.test(m[2]));
  for (let m of text.matchAll(JWT))
    insideJwt(m[1])?.role === "service_role" && add("a Supabase service key", m[0], m.index, !0);
  if (formOnly)
    return out;
  if (SETTINGS_FILE.test(file))
    for (let m of text.matchAll(SETTING))
      add("a secret setting", m[1], m.index, m[1].length >= 10 && /\d/.test(m[1]) && /[a-z]/i.test(m[1]));
  if (!NOISY.test(file))
    for (let m of text.matchAll(NAMED))
      looksRandom(m[1]) && !ADDRESS.test(m[1]) && add(LOOKS_SECRET, m[1], m.index, !1);
  if (!NOISY.test(file))
    for (let m of text.matchAll(PASSWORD))
      /\d/.test(m[1]) && /[a-z]/i.test(m[1]) && /[A-Z]|[^\w]/.test(m[1]) && !ADDRESS.test(m[1]) && add(LOOKS_SECRET, m[1], m.index, !1);
  return out;
}
var git = (dir, args) => runProgram(findProgram("git") ?? "git", args, dir);
async function filesIn(dir) {
  let listed2 = await git(dir, ["ls-files", "-z"]);
  if (!listed2 || listed2.code !== 0)
    throw new Error("Git could not list the project's files.");
  return listed2.out.split("\0").filter((f) => f && !NOT_OURS.test(f));
}
function readText(dir, file, maxBytes = MAX_BYTES) {
  let full = path.join(dir, file), stat = fs.lstatSync(full, { throwIfNoEntry: !1 });
  if (!stat?.isFile() || stat.size > maxBytes)
    return null;
  let text = fs.readFileSync(full, "utf-8");
  return text.includes("\0") ? null : text;
}
async function gitleaks(program, mode, dir, commit) {
  let temp = fs.mkdtempSync(path.join(os.tmpdir(), "safebuddy-keys-"));
  try {
    let [config, report] = [path.join(temp, "rules.toml"), path.join(temp, "report.json")];
    fs.writeFileSync(config, `[extend]
useDefault = true
`);
    let args = [mode, ".", "--no-banner", "--redact", "--log-level", "error", "--exit-code", "0", "--config", config, "--gitleaks-ignore-path", temp, "--ignore-gitleaks-allow", "--report-format", "json", "--report-path", report];
    return (await runProgram(program, commit ? [...args, `--log-opts=${commit}`] : args, dir))?.code === 0 ? JSON.parse(fs.readFileSync(report, "utf-8")) : null;
  } catch {
    return null;
  } finally {
    fs.rmSync(temp, { recursive: !0, force: !0 });
  }
}
var slashes = (f) => f.replace(/\\/g, "/").replace(/^\.\//, ""), byForm = (l) => l.RuleID !== "jwt" && /^\W*REDACTED\W*$/.test(l.Match), kindOf = (l) => byForm(l) ? `a key of the kind "${l.RuleID}"` : LOOKS_SECRET;
async function keysInFiles(dir) {
  let files = await filesIn(dir), texts = /* @__PURE__ */ new Map();
  for (let f of files) {
    let text = readText(dir, f);
    text !== null && texts.set(f, text);
  }
  let keys = [...texts].flatMap(([f, text]) => keysIn(f, text)), program = findProgram("gitleaks"), lines = program ? await gitleaks(program, "dir", dir) : null;
  for (let l of lines ?? []) {
    let file = slashes(l.File), text = texts.get(file);
    if (text === void 0 || NOISY.test(file) || PRACTICE.test(file) && !byForm(l) || keys.some((k) => k.file === file && k.line === l.StartLine))
      continue;
    let from = Math.max(0, l.StartColumn - 2), value = /[\w+/=.~-]{8,}/g.exec((text.split(`
`)[l.StartLine - 1] ?? "").slice(l.Match.startsWith("REDACTED") ? from : 0).replace(/^.*?[:=]\s*/, ""))?.[0] ?? "";
    value && !NOT_REAL.test(value) && keys.push({ file, line: l.StartLine, kind: kindOf(l), sure: byForm(l) && !PRACTICE.test(file), value });
  }
  return { keys, files: files.length, program: lines !== null };
}
async function keysBeforeCommit(repoPath) {
  let lists = await Promise.all([
    git(repoPath, ["ls-files", "-z", "--modified", "--others", "--exclude-standard"]),
    git(repoPath, ["diff", "--cached", "--name-only", "--relative", "--diff-filter=d", "-z"])
  ]), files = new Set(lists.flatMap((l) => l?.code === 0 ? l.out.split("\0") : []).filter((f) => f && !NOT_OURS.test(f))), findings = [];
  for (let file of files) {
    let text = readText(repoPath, file);
    if (text === null)
      continue;
    let saved = await git(repoPath, ["show", `HEAD:./${file}`]), sure = keysIn(file, text).filter((k) => k.sure && !(saved?.code === 0 && saved.out.includes(k.value)));
    sure.length !== 0 && findings.push(projectFinding({
      check: "key-before-commit",
      asvs: ASVS,
      place: `${file} (not committed)`,
      file,
      line: sure[0].line,
      result: "POSSIBLE",
      severity: "high",
      reason: `${listed(sure)}. Take it out, or let Git ignore the file, before you commit`,
      cause: `key-before-commit:${file}`
    }));
  }
  return findings;
}
var HISTORY_WORDS = "AKIA|ASIA|gh[pousr]_|github_pat_|glpat-|k_live_|xox[abprs]-|(^|[^a-z])sk-[A-Za-z0-9_-]{20}|SG\\.[A-Za-z0-9_-]{22}|npm_[A-Za-z0-9]{36}|whsec_|hooks\\.slack\\.com|api/webhooks/|:AA[A-Za-z0-9_-]{33}|hf_[A-Za-z0-9]{30}|gsk_[A-Za-z0-9]{40}|GOCSPX-|shp(at|ca|pa|ss)_|sb_secret_|do[opr]_v1_|eyJ[A-Za-z0-9_-]{8,}\\.|PRIVATE KEY|://[^ ]*:[^ ]*@";
async function keysInHistory(repoPath, commit) {
  let log = await git(repoPath, ["log", "-p", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--relative", `-G${HISTORY_WORDS}`, "--format=commit %H", commit, "--", "."]);
  if (!log || log.code !== 0)
    return null;
  let out = [], [at, file, added] = ["", "", ""], flush = () => {
    file && added && !NOT_OURS.test(file) && out.push(...keysIn(file, added, !0).map((k) => ({ ...k, commit: at }))), added = "";
  };
  for (let line of log.out.split(`
`))
    /^commit [0-9a-f]{40}$/.test(line) ? (flush(), at = line.slice(7), file = "") : line.startsWith("+++ ") ? (flush(), file = line.startsWith("+++ b/") ? line.slice(6).trim() : "") : line.startsWith("+") && (added += `${line.slice(1)}
`);
  return flush(), out;
}
var ASVS = "13.3.1", listed = (keys) => [...new Map(keys.map((k) => [`${k.kind} ${k.line}`, `${k.kind} in line ${k.line}`])).values()].slice(0, 5).join(", ");
async function keyFindings(o) {
  let { keys, files, program } = await keysInFiles(o.dir), byFile = /* @__PURE__ */ new Map();
  for (let k of keys)
    byFile.set(k.file, [...byFile.get(k.file) ?? [], k]);
  let findings = [...byFile].map(([file, found]) => {
    let sure = found.filter((k) => k.sure);
    return projectFinding({
      check: "leaked-key",
      asvs: ASVS,
      place: file,
      file,
      line: (sure[0] ?? found[0]).line,
      result: sure.length > 0 ? "HOLE PROVEN" : "POSSIBLE",
      severity: sure.length > 0 ? "high" : "low",
      reason: sure.length > 0 ? `${listed(sure)}. Everybody who can read this code can use it` : `${listed(found)}; a person has to say whether it is a real one`,
      cause: `leaked-key:${file}`
    });
  });
  if (findings.length === 0 && findings.push(projectFinding({ check: "leaked-key", asvs: ASVS, place: "all files", result: "SAFE", reason: `no key or password was found in ${files} files`, cause: "leaked-key:all" })), o.history) {
    let now = new Set(keys.map((k) => k.value)), old = await keysInHistory(o.repoPath, o.commit), gone = new Map((old ?? []).filter((k) => k.sure && !now.has(k.value)).map((k) => [k.file, k]));
    for (let k of gone.values())
      findings.push(projectFinding({
        check: "key-in-history",
        asvs: ASVS,
        place: `${k.file} (Git history)`,
        result: "POSSIBLE",
        severity: "medium",
        reason: `${k.kind} was added in commit ${k.commit.slice(0, 7)}. It is no longer in the files, but everybody with the repository can still read it. If it was not replaced since, replace it now`,
        cause: `key-in-history:${k.file}`
      }));
    old === null ? findings.push(projectFinding({ check: "key-in-history", asvs: ASVS, place: "Git history", result: "NOT CHECKED", reason: "reading the history took too long or failed", cause: "key-in-history:all" })) : gone.size === 0 && findings.push(projectFinding({ check: "key-in-history", asvs: ASVS, place: "Git history", result: "SAFE", reason: "no other key was found in older versions", cause: "key-in-history:all" }));
  }
  return { findings, keys, notes: [program ? "Keys were searched with Gitleaks and SafeBuddy's own patterns." : "Keys were searched with SafeBuddy's own patterns only; with Gitleaks installed it knows more kinds."] };
}
function placesOf(keys, dir, files) {
  let out = [];
  for (let file of files) {
    let text = readText(dir, file);
    if (text !== null)
      for (let { value, kind } of keys) {
        if (value.length < 12 || !/\d/.test(value))
          continue;
        let base64 = [0, 1, 2].map((shift) => Buffer.from(`${" ".repeat(shift)}${value}`).toString("base64").slice(shift ? 4 : 0, -4)), at = [value, ...value.length >= 24 ? [value.slice(-Math.ceil(value.length / 3))] : [], Buffer.from(value).toString("hex"), [...value].reverse().join(""), ...base64.filter((b) => b.length >= 8)].map((f) => text.indexOf(f)).find((i) => i >= 0);
        at !== void 0 && out.push({ file, line: text.slice(0, at).split(`
`).length, kind });
      }
  }
  return out;
}
export {
  PRACTICE,
  filesIn,
  keyFindings,
  keysBeforeCommit,
  keysIn,
  keysInFiles,
  placesOf,
  readText
};
