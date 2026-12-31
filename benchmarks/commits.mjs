#!/usr/bin/env node
/**
 * Does CTXbuddy pick the right code? Asked of real commits instead of tasks written for the purpose.
 *
 * For each commit, CTXbuddy gets the commit's message and the code from before it. The commit then
 * shows which lines had to change. Counted is how many of these places were visible in the answer.
 *
 *   node benchmarks/commits.mjs <git repo> [--count 60] [--skip 0] [--compiler <dist/index.js>] [--json <file>]
 *
 * Works on a clone in the temp folder; the repo itself is only read. No AI is involved, so the second
 * step ("after choosing") assumes the best possible choice from what the first answer named. It is a
 * limit, not a result. `--wrong 1` adds one wrong choice for every right one.
 *
 * `--list <file>` writes the commit messages and stops. `--tasks <file>` reads them back, with another
 * text for some, or `hints`: {"<commit>": {"task": "...", "hints": ["..."]}}.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const repo = args[0];
if (!repo || repo.startsWith("--")) {
  console.error("Usage: node benchmarks/commits.mjs <git repo> [--count 60] [--skip 0] [--compiler <dist/index.js>] [--wrong 0] [--json <file>]");
  process.exit(1);
}
const here = path.dirname(fileURLToPath(import.meta.url));
const { ContextCompiler, detectLanguage } = await import(pathToFileURL(path.resolve(option("compiler", path.join(here, "../packages/compiler/dist/index.js")))));

const isTest = (file) => /(^|\/)(tests?|__tests__)\/|\.test\.|Tests?\.java$|(^|\/)test_\w+\.py$/.test(file);
const clone = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-commits-"));
const git = (...a) => execFileSync("git", ["-C", clone, ...a], { encoding: "utf8", maxBuffer: 1e9, stdio: ["ignore", "pipe", "ignore"] });

/** Commits that change 1 to 8 existing code files, newest first. */
function pickCommits(count, skip) {
  const out = [];
  // Everything in one call: starting git for each commit takes most of the time on Windows.
  const log = git("log", `-${(count + skip) * 6}`, "--no-merges", "-p", "-U0", "--no-renames", "--no-ext-diff", "--diff-filter=M", "--format=%x00%H%x01%P%x01%B%x01", "HEAD");
  for (const entry of log.split("\0").slice(1)) {
    if (out.length >= count) break;
    const [hash, parent, message, diff = ""] = entry.split("\x01");
    if (!parent) continue; // the first commit has nothing before it
    const places = {};
    let file = "";
    for (const line of diff.split("\n")) {
      if (line.startsWith("diff --git ")) file = "";
      if (line.startsWith("--- a/") && !file) file = line.slice(6).trimEnd();
      const at = /^@@ -(\d+)(?:,(\d+))? /.exec(line);
      if (at && file) (places[file] ??= []).push([+at[1], +at[1] + Math.max(at[2] === undefined ? 1 : +at[2], 1) - 1]);
    }
    const files = Object.keys(places).filter((f) => detectLanguage(f) && !isTest(f));
    const task = message.replace(/^(?:Co-Authored-By|Signed-off-by).*$/gim, "").trim();
    if (files.length === 0 || files.length > 8 || task.split(/\s+/).length < 4 || skip-- > 0) continue;
    out.push({ hash, task, places: files.flatMap((f) => places[f].map(([from, to]) => ({ file: f, from, to }))), files });
  }
  return out.reverse();
}

/** True when the answer has a changed line of this place, as the file has it. */
function visible(items, place, source) {
  const lines = source.slice(place.from - 1, place.to).map((l) => l.trim()).filter((l) => l.length > 1);
  return items.some(
    (i) =>
      i.filePath === place.file && i.startLine <= place.to && i.endLine >= place.from &&
      (lines.length === 0 ? i.tier === 1 : lines.some((l) => i.content.includes(l)))
  );
}

const total = { commits: 0, places: 0, files: 0, first: { visible: 0, files: 0, tokens: 0, code: 0, rightCode: 0 }, named: 0, chosen: { visible: 0, tokens: 0 }, asked: 0 };
const rows = [];
try {
  execFileSync("git", ["clone", "-q", "--no-hardlinks", "-c", "core.autocrlf=false", path.resolve(repo), clone]);
  const commits = pickCommits(+option("count", 60), +option("skip", 0));
  if (option("list")) {
    fs.writeFileSync(option("list"), JSON.stringify(Object.fromEntries(commits.map((c) => [c.hash, { task: c.task }])), null, 1));
    commits.length = 0;
  }
  const given = option("tasks") ? JSON.parse(fs.readFileSync(option("tasks"), "utf8")) : {};
  const compiler = new ContextCompiler();
  for (const c of commits) {
    const task = given[c.hash]?.task ?? c.task;
    const hints = given[c.hash]?.hints;
    git("checkout", "-q", "-f", `${c.hash}^`);
    if (compiler.gitCoChangesCache) compiler.gitCoChangesCache.fetchedAt = 0; // read the history again
    const answer = await compiler.compile(clone, { task, hints, tokenBudget: 4000, shortlist: true });
    const sources = new Map(c.files.map((f) => [f, fs.readFileSync(path.join(clone, f), "utf8").split(/\r?\n/)]));
    const seen = c.places.filter((p) => visible(answer.items, p, sources.get(p.file)));

    // The smallest indexed piece around each place, if the answer names it.
    const named = new Set([...answer.items.map((i) => i.symbolId), ...answer.otherPlaces.flatMap((o) => o.symbols.map((s) => s.symbolId))]);
    const want = new Set();
    let inNamed = 0;
    const nodes = (await compiler.getGraphSnapshot(clone)).nodes;
    for (const p of c.places) {
      const around = nodes.filter((s) => s.filePath === p.file).filter((s) => s.startLine <= p.to && s.endLine >= p.from);
      const best = around.sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0];
      if (!best || !named.has(best.id)) continue;
      want.add(best.id);
      inNamed++;
    }
    const wrong = [...named].filter((id) => !want.has(id)).slice(0, want.size * +option("wrong", 0));
    const again = want.size > 0 ? await compiler.compile(clone, { task, focusSymbols: [...want, ...wrong], shortlist: true }) : null;
    const chosen = c.places.filter((p) => seen.includes(p) || (again && visible(again.items, p, sources.get(p.file))));

    const sentFiles = new Set(answer.items.map((i) => i.filePath));
    total.commits++;
    total.places += c.places.length;
    total.files += c.files.length;
    total.first.visible += seen.length;
    total.first.files += c.files.filter((f) => sentFiles.has(f)).length;
    total.first.tokens += answer.usedTokens;
    total.first.code += answer.items.reduce((n, i) => n + i.tokens, 0);
    total.first.rightCode += answer.items.filter((i) => c.files.includes(i.filePath)).reduce((n, i) => n + i.tokens, 0);
    total.named += inNamed;
    total.chosen.visible += chosen.length;
    total.chosen.tokens += again?.usedTokens ?? 0;
    total.asked += answer.items.length === 0 ? 1 : 0;
    rows.push({ commit: c.hash.slice(0, 7), subject: c.task.split("\n")[0], places: c.places.length, visible: seen.length, named: inNamed, chosen: chosen.length, tokens: answer.usedTokens, best: answer.items[0]?.name });
  }
} finally {
  fs.rmSync(clone, { recursive: true, force: true, maxRetries: 5 });
}
if (option("json")) fs.writeFileSync(option("json"), JSON.stringify({ total, rows }, null, 1));
const pc = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : "-");
console.log(
  [
    `${total.commits} commits, ${total.places} changed places in ${total.files} files`,
    `First answer:    ${pc(total.first.visible, total.places)} of the places visible, ${pc(total.named, total.places)} named, ${Math.round(total.first.tokens / total.commits)} tokens`,
    `                 only a list for ${total.asked} of ${total.commits}; of the code sent, ${pc(total.first.rightCode, total.first.code)} was from a file that changed`,
    `After choosing:  at most ${pc(total.chosen.visible, total.places)} visible, ${Math.round((total.first.tokens + total.chosen.tokens) / total.commits)} tokens in all`,
  ].join("\n")
);
