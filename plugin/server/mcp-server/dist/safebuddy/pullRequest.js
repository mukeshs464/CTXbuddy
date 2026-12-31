// packages/mcp-server/dist/safebuddy/pullRequest.js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { copyAt } from "../proofBase.js";
import { withoutNames } from "./access.js";
import { NOT_COVERED, commitOf, runCheck } from "./check.js";
import { libraryOf, lookAtCode, ofCode } from "./code/look.js";
import { CONFIG_NAME, mayAskPublicList, readSafeConfig } from "./config.js";
import { hideValues } from "./hide.js";
import { folderInRepo } from "./sarif.js";
import { mayAttack } from "./approval.js";
import { PULL_MARKER, pullText } from "./pullText.js";
import { folderInRepo as folderInRepo2, toSarif } from "./sarif.js";
function git(cwd, ...args) {
  let r = spawnSync("git", args, { cwd, encoding: "utf-8", windowsHide: !0 });
  return r.status === 0 ? r.stdout.trim() : null;
}
function openPull(repoPath, baseRef, headRef = "HEAD") {
  let head = commitOf(repoPath, headRef), base = git(repoPath, "merge-base", commitOf(repoPath, baseRef), head)?.split(/\s+/)[0];
  if (!base)
    throw new Error(`${headRef} and ${baseRef} have no common commit here. On GitHub, check out the whole history with fetch-depth: 0.`);
  if (base === head)
    throw new Error(`${headRef} brings nothing new to ${baseRef}.`);
  let changed = new Set((git(repoPath, "-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", base, head) ?? "").split(`
`)), folder = folderInRepo(repoPath), touched = (...files) => files.filter((f) => changed.has(path.posix.normalize(`${folder}${f.replaceAll("\\", "/")}`))), pull = { repoPath, base, head, libraries: !0, notes: [] }, copy = copyAt(repoPath, base);
  try {
    if (pull.libraries = mayAskPublicList(copy.cwd), fs.existsSync(path.join(copy.cwd, CONFIG_NAME))) {
      let cfg = readSafeConfig(copy.cwd), settings = touched(CONFIG_NAME, path.relative(copy.cwd, cfg.app.file));
      settings.length > 0 && pull.notes.push(`This pull request changes ${settings.join(" and ")}. The check used the settings from before; a person should look at what the new ones allow.`);
      let here = (p) => path.join(repoPath, path.relative(copy.cwd, p));
      pull.cfg = { ...cfg, file: here(cfg.file), app: { ...cfg.app, file: here(cfg.app.file), appDir: here(cfg.app.appDir) } };
    } else
      pull.notes.push(`The app itself was not attacked: the version before has no ${CONFIG_NAME}.${touched(CONFIG_NAME).length > 0 ? " This pull request adds it; it counts from the next one on." : ""}`);
  } catch (e) {
    pull.problem = e.message.replaceAll(copy.cwd + path.sep, "");
  } finally {
    copy.remove();
  }
  return pull;
}
var sameHole = (f) => `${f.check} ${f.check === "old-library" ? libraryOf(f) : withoutNames(f.page)}`;
function compareFindings(before, after) {
  let out = { opened: [], maybeOld: [], possible: [], closed: [], lost: [], stillOpen: 0 }, results = (all) => {
    let by = /* @__PURE__ */ new Map();
    for (let f of all)
      by.set(sameHole(f), (by.get(sameHole(f)) ?? /* @__PURE__ */ new Set()).add(f.result));
    return by;
  }, [old, now] = [results(before ?? []), results(after)];
  for (let f of after) {
    let was = old.get(sameHole(f));
    f.result === "HOLE PROVEN" ? was?.has("HOLE PROVEN") ? out.stillOpen++ : before === null || was?.has("NOT CHECKED") ? out.maybeOld.push(f) : out.opened.push(f) : f.result === "POSSIBLE" ? before !== null && !was?.has("POSSIBLE") && !was?.has("HOLE PROVEN") && out.possible.push(f) : f.result === "NOT CHECKED" && (was?.has("SAFE") || was?.has("HOLE PROVEN")) && out.lost.push(f);
  }
  let unread = after.some((f) => f.check === "old-library" && f.result === "NOT CHECKED");
  for (let f of before ?? []) {
    if (f.result !== "HOLE PROVEN" || f.check === "old-library" && unread)
      continue;
    let is = now.get(sameHole(f));
    (!is || !is.has("HOLE PROVEN") && !is.has("NOT CHECKED") && !is.has("POSSIBLE")) && out.closed.push(f);
  }
  return out;
}
function compareKeys(before, after) {
  let isKey = (f) => f.check === "leaked-key", known = new Set(before.keys.map((k) => k.value)), out = compareFindings(before.findings.filter((f) => isKey(f) && f.result !== "HOLE PROVEN"), after.findings.filter((f) => isKey(f) && f.result !== "HOLE PROVEN"));
  for (let f of after.findings.filter((x) => isKey(x) && x.result === "HOLE PROVEN")) {
    let [fresh] = after.keys.filter((k) => k.file === f.file && k.sure && !known.has(k.value));
    fresh ? out.opened.push({ ...f, line: fresh.line, reason: `${fresh.kind} in line ${fresh.line} is new. Everybody who can read this code can use it` }) : out.stillOpen++;
  }
  let now = new Set(after.keys.map((k) => k.value));
  return out.closed.push(...before.findings.filter((f) => isKey(f) && f.result === "HOLE PROVEN" && before.keys.filter((k) => k.file === f.file && k.sure).every((k) => !now.has(k.value)))), out;
}
async function checkPull(pull, o) {
  let { repoPath, cfg } = pull;
  o.say("Looking for new keys and libraries");
  let look = (commit) => lookAtCode({ repoPath, commit, askPublicList: pull.libraries, history: !0 }), [codeBefore, codeAfter] = await Promise.all([look(pull.base), look(pull.head)]), problem = pull.problem, notes = [...pull.notes], before = null, after = null;
  if (cfg && !problem) {
    let said = (which) => (l) => o.say(`${which}: ${l.replace(/, \d+ proven holes$/, "")}`), run = { repoPath, cfg, compiler: o.compiler };
    before = await runCheck({ ...run, ref: pull.base, code: codeBefore, say: said("Before") }).catch((e) => (notes.push(`The version before could not be tested, so nobody knows whether its holes are new: ${hideValues(e.message)}`), null)), after = await runCheck({ ...run, ref: pull.head, code: codeAfter, access: before?.access, say: said("New") }).catch((e) => (problem = `the new version could not be tested: ${hideValues(e.message)}`, null));
  }
  let running = after ? compareFindings(before ? before.findings.filter((f) => !ofCode(f)) : null, after.findings.filter((f) => !ofCode(f))) : null, others = (l) => l.findings.filter((f) => ofCode(f) && f.check !== "leaked-key"), parts = [...running ? [running] : [], compareKeys(codeBefore, codeAfter), compareFindings(others(codeBefore), others(codeAfter))], all = (k) => parts.flatMap((p) => p[k]), findings = after?.findings ?? codeAfter.findings, [opened, maybeOld] = [all("opened"), all("maybeOld")];
  return {
    // A hole is a hole, also when the rest could not be tested.
    verdict: opened.length + maybeOld.length > 0 ? "BLOCKED" : problem ? "NOT CHECKED" : "NO NEW HOLE",
    base: pull.base,
    head: pull.head,
    attacked: after !== null,
    ...problem ? { problem } : {},
    opened,
    maybeOld,
    possible: all("possible"),
    closed: all("closed"),
    lost: all("lost"),
    stillOpen: parts.reduce((n, p) => n + p.stillOpen, 0),
    checks: findings.length,
    notChecked: findings.filter((f) => f.result === "NOT CHECKED").length,
    notCovered: NOT_COVERED,
    notes
  };
}
export {
  PULL_MARKER,
  checkPull,
  compareFindings,
  compareKeys,
  folderInRepo2 as folderInRepo,
  mayAttack,
  openPull,
  pullText,
  toSarif
};
