// packages/compiler/dist/gitOutput.js
import { capLines, foldPaths, onRuns } from "./outputLines.js";
var GIT = String.raw`(?:git|yadm)(?: (?:-C|-c) (?:"[^"]*"|'[^']*'|\S+)| -[pP]| --[\w-]+(?:=\S+)?)*`, PROGRESS = new RegExp([
  String.raw`^(?:remote: )?(?:(?:Enumerating|Counting|Compressing|Writing|Receiving|Finding|Unpacking) (?:objects|sources)|Resolving deltas|Updating files|Filtering content|Checking out files|(?:Down|Up)loading LFS objects): `,
  String.raw`^(?:remote: )?Total \d+ \(delta \d+\), reused \d`,
  String.raw`^(?:Delta compression using |Checking connectivity\.\.\.|Auto packing the repository|remote:\s*$)`
].join("|")), LINE_ENDINGS = /^warning: (?:in the working copy of '(.+)', (\w+ will be replaced by \w+) the next time Git touches it|(\w*LF will be replaced by \w*LF) in (.+?)\.?)$/, LINE_ENDINGS_2 = /^The file will have its original line endings in your working directory\.?$/, NAMED_FILES = 3;
function foldLineEndings(lines) {
  let warnings = /* @__PURE__ */ new Map(), out = [];
  for (let l of lines) {
    let m = LINE_ENDINGS.exec(l);
    if (!m) {
      LINE_ENDINGS_2.test(l) || out.push(l);
      continue;
    }
    let what = m[2] ?? m[3], files = warnings.get(what);
    files || (warnings.set(what, files = /* @__PURE__ */ new Set()), out.push({ what, files })), files.add(m[1] ?? m[4]);
  }
  return out.map((l) => {
    if (typeof l == "string")
      return l;
    let some = Array.from(l.files).slice(0, NAMED_FILES).join(", ");
    return `warning: ${l.what} the next time Git touches ${l.files.size > NAMED_FILES ? `${l.files.size} files (${some}, ...)` : some}`;
  });
}
var byState = (label) => (rows) => {
  let states = /* @__PURE__ */ new Map();
  for (let [, state = "", file] of rows) {
    let list = states.get(state) ?? [];
    states.set(state, list), list.push(file);
  }
  return Array.from(states).flatMap(([state, list]) => foldPaths(list).map((l) => label(state) + l));
};
function foldRemotes(rows) {
  let uses = /* @__PURE__ */ new Map();
  for (let [, remote, use] of rows)
    uses.set(remote, [...uses.get(remote) ?? [], use]);
  return Array.from(uses, ([remote, use]) => use.length > 1 ? remote : `${remote} (${use[0]})`);
}
function foldBlame(rows) {
  let last = "";
  return rows.flatMap(([, hash, file, author, date, n, code]) => {
    let commit = [hash, file, author, date].filter(Boolean).join(" "), row = ` ${n}:${code}`;
    return commit === last ? [row] : (last = commit, [commit, row]);
  });
}
var COMMIT = /^commit ([0-9a-f]{9})[0-9a-f]{31}( \(.+\))?$/;
function foldLogHeaders(lines) {
  let out = [];
  for (let i = 0; i < lines.length; i++) {
    let commit = COMMIT.exec(lines[i]), next = commit && lines[i + 1]?.startsWith("Merge: ") ? i + 2 : i + 1, author = commit && /^Author: +(.+?)(?: <.*>)?$/.exec(lines[next] ?? ""), date = author && /^Date: +(.+?)(?: [+-]\d{4})?$/.exec(lines[next + 1] ?? "");
    if (!commit || !date) {
      out.push(lines[i]);
      continue;
    }
    out.push(`commit ${commit[1]}${commit[2] ?? ""} ${date[1]} ${author[1]}`), i = next + 1;
  }
  return out;
}
function dropDiffHeaders(lines) {
  let inHeader = !1;
  return lines.filter((l) => (l.startsWith("diff --git ") ? inHeader = !0 : inHeader && !/^(?:index|---|\+\+\+|new|deleted|old|similarity|dissimilarity|rename|copy) /.test(l) && (inHeader = !1), !(inHeader && /^(?:index [0-9a-f]+\.\.|--- (?:"?a\/|\/dev\/null)|\+\+\+ (?:"?b\/|\/dev\/null)|(?:rename|copy) (?:from|to) )/.test(l))));
}
var STATUS_ROW = /^\t(new file|modified|deleted|renamed|copied|typechange|both (?:modified|added|deleted)|(?:added|deleted) by (?:us|them)):\s+(\S+)$/, STATUS_ADVICE = /^\s+\(use "git .*\)$|^(?:no changes|nothing) added to commit .*\(use "git /;
function tidyGit(command, printed) {
  let lines = foldLineEndings(printed.filter((l) => !PROGRESS.test(l) && !STATUS_ADVICE.test(l)));
  return lines = onRuns(lines, STATUS_ROW, byState((s) => `	${s}: `)), /\b(?:diff|show|log|stash)\b/.test(command) && (lines = dropDiffHeaders(foldLogHeaders(lines))), /\bstatus\b/.test(command) && (lines = onRuns(lines, /^( [MTD]|[MTADRC][ MTD]|\?\?|!!|[ADU]{2}) ([^\s"]+)$/, byState((s) => `${s} `))), /--name-status\b|\b(?:reset|checkout|switch)\b/.test(command) && (lines = onRuns(lines, /^([MTADU])\t([^\s"]+)$/, byState((s) => `${s}	`))), /\b(?:rm|add)\b/.test(command) && (lines = onRuns(lines, /^(rm|add|remove) '([^\s']+)'$/, byState((s) => `${s} `))), /\bremote\b/.test(command) && (lines = onRuns(lines, /^(\S+\t\S+) \((fetch|push)\)$/, foldRemotes)), /\bblame\b/.test(command) && (lines = onRuns(lines, /^(\^?[0-9a-f]{7,40}) (?:(\S+) +)?\((.+?) +(\d{4}-\d\d-\d\d) [\d:]{8} [+-]\d{4} +(\d+)\)(.*)$/, foldBlame)), /\bbranch\b/.test(command) && (lines = onRuns(lines, /^()  ((?:remotes\/)?[\w.-]+\/\S+)$/, byState(() => "  ")).map((l) => /^[* +] \S+ {2,}[0-9a-f]{7,} /.test(l) ? l.replace(/(?<=\S) {2,}/, " ") : l)), /--(?:stat|compact-summary)\b|\b(?:merge|pull|stash|am|apply|rebase|cherry-pick|revert|bisect)\b/.test(command) && (lines = onRuns(lines, /^ (\S+) +\| +(\d+) ?(\+*)(-*)$/, (rows) => foldPaths(rows.map(([, file, n, plus, minus]) => `${file} ${n} ${plus && "+"}${minus && "-"}`.trimEnd()), { separator: ", " }).map((l) => ` ${l}`))), lines = onRuns(lines, /^ (create|delete) mode \d+ (\S+)$/, byState((s) => ` ${s}d `)), lines = onRuns(lines, /^ \* \[new (branch|tag)\] +(?:\S+) +-> (\S+)$/, byState((s) => ` * [new ${s}] `)), lines = onRuns(lines, /^ - \[(deleted)\] +(?:\(none\) +-> )?(\S+)$/, byState((s) => ` - [${s}] `)), lines.map((l) => /^ [ +*=!-] (?:\[[^\]]+\]|[0-9a-f]{7,}\.{2,3}[0-9a-f]{7,}) +\S+ +-> \S/.test(l) ? l.replace(/(?<=\S) {2,}/g, " ") : l);
}
var RUNS_HOOKS = /\b(?:commit|push|merge|pull|rebase|am|cherry-pick|revert)\b/;
function compactGit(command, lines) {
  let advice = !1, kept = compactGitStatus(command, lines).filter((l) => {
    /^You are in 'detached HEAD' state\./.test(l) && (advice = !0);
    let drop = advice || /^hint:/.test(l) || PASSED_HOOK.test(l);
    return /advice\.detachedHead to false$/.test(l) && (advice = !1), !drop;
  });
  return /\bbranch\b/.test(command) ? onRuns(kept, /^ {2}([^\s/]+)$/, (rows) => [`  ${rows.map((r) => r[1]).join(" ")}`]) : RUNS_HOOKS.test(command) ? capLines(kept) : kept;
}
var PASSED_HOOK = /\.{3,}(?:\(no files to check\))?(?:Passed|Skipped)$|^\[(?:STARTED|COMPLETED)\] /;
function compactGitStatus(command, lines) {
  let short = tidyGit(command, lines).filter((l) => l !== "").map((l) => l.replace(/^Changes to be committed:$/, "Staged:").replace(/^Changes not staged for commit:$/, "Not staged:").replace(/^Your branch is up to date with '(.+)'\.$/, "Up to date with $1").replace(/^\t(?:([a-z ]+):\s+)?/, (_, state) => state ? ` ${state}: ` : " "));
  return onRuns(short, /^ (?:([a-z][a-z ]+): )?([^\s:]+)$/, byState((s) => s ? ` ${s}: ` : " "));
}
function compactGitLog(command, lines) {
  let folded = tidyGit(command, lines), isCommit = (l) => /^commit [0-9a-f]{9} /.test(l);
  if (!folded.some(isCommit) || !folded.every((l) => l === "" || isCommit(l) || l.startsWith("    ")))
    return folded;
  let out = [], needsSubject = !1;
  for (let l of folded)
    isCommit(l) ? out.push(l.slice(7)) : needsSubject && l !== "" && (out[out.length - 1] += `: ${l.trim()}`), needsSubject = isCommit(l) || needsSubject && l === "";
  return out;
}
var GENERATED_FILE = /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|\.min\.(?:js|css)|\.map)$/;
function compactGitDiff(command, lines) {
  let out = [], hidden = 0, hiding = !1, flush = () => {
    hidden > 0 && out.push(`(${hidden} lines of a generated file left out)`), hidden = 0;
  };
  for (let line of tidyGit(command, lines))
    line.startsWith("diff --git ") ? (flush(), hiding = GENERATED_FILE.test(line), out.push(line)) : hiding ? hidden++ : out.push(line);
  return flush(), out;
}
export {
  GIT,
  PASSED_HOOK,
  compactGit,
  compactGitDiff,
  compactGitLog,
  compactGitStatus,
  tidyGit
};
