// packages/compiler/dist/outputCompress.js
import { compactGit, compactGitDiff, compactGitLog, compactGitStatus, GIT, PASSED_HOOK, tidyGit } from "./gitOutput.js";
import { compactGitHub, compactJson, plainCiLog } from "./githubOutput.js";
import { BUILT_IN_FILTERS, filterLines, matchesCommand } from "./outputFilters.js";
import { capLines, cleanLines, collapseRepeats, foldPaths, onRuns, plainLines } from "./outputLines.js";
import { printedCommands } from "./shellScript.js";
import { BUILT_IN_FILTERS as BUILT_IN_FILTERS2, failedTests, filterLines as filterLines2, matchesCommand as matchesCommand2 } from "./outputFilters.js";
import { printedCommands as printedCommands2, splitScript, UnsupportedScript } from "./shellScript.js";
var MIN_CHARS = 300, MIN_LAYOUT_CHARS = 150, GIT_WORK = "add|am|apply|bisect|blame|branch|checkout|cherry-pick|clean|clone|commit|fetch|gc|init|maintenance|merge|mv|pull|push|rebase|remote|reset|restore|revert|rm|stash|submodule|switch|tag|worktree", GIT_NAMES = String.raw`(?:ls-files|ls-tree\b.* --name-only|diff\b.* --name-only|tag(?: (?:-l|--list))?(?: [^-]\S*)?$)`, GIT_FILE = String.raw`show\b.*\s[^\s:]+:[^\s]`, KIND_PATTERNS = [
  ["list", new RegExp(`^${GIT} ${GIT_NAMES}`)],
  ["git-status", new RegExp(`^${GIT} status\\b`)],
  ["git-log", new RegExp(`^${GIT} log\\b`)],
  ["git-diff", new RegExp(`^(?:${GIT} (?:diff|(?!${GIT_FILE})show|stash show)|gh pr diff|glab mr diff)\\b`)],
  ["git", new RegExp(`^(?:${GIT} (?:${GIT_WORK})|gt \\w+|gh (?:pr checkout|repo (?:clone|sync)))\\b`)],
  [
    "install",
    /^(?:npm (?:i|install|ci|add)|pnpm (?:i|install|add)|yarn(?: install| add)?|(?:python -m )?pip3? install|uv (?:sync|add|pip install))(?:\s|$)/
  ],
  [
    "test",
    /^(?:npm (?:run )?t(?:est)?(?:[:\s]|$)|(?:pnpm|yarn) (?:run )?test|(?:npx )?(?:vitest|jest|mocha|playwright test)\b|node --test|(?:python3? -m )?pytest\b|go test|cargo (?:nextest|test)|dotnet test|make (?:test|check)$|(?:bundle exec )?rspec\b|(?:npx )?(?:turbo|nx)(?: run)? test\b|(?:\.?[/\\])?(?:mvnw?|gradlew?)(?:\.cmd|\.bat)?\b.*\b(?:test|verify)\b)/
  ],
  [
    "build",
    new RegExp("^(?:" + [
      String.raw`(?:npm|pnpm|yarn|bun) run (?:build|lint|typecheck|type-check|check)`,
      String.raw`(?:npx )?(?:tsc|vue-tsc|eslint|oxlint|stylelint|markdownlint(?:-cli2)?|vite build|next build|webpack|rollup|tsup|esbuild|biome)\b`,
      String.raw`(?:npx )?(?:prettier\b.* (?:--check|-c)|(?:turbo|nx)(?: run)? (?:build|lint|typecheck))\b`,
      String.raw`(?:python3? -m )?(?:ruff check|mypy|flake8|pylint|basedpyright|pyright)\b|ty check\b|(?:uvx?|poetry) run (?:ruff check|mypy|pyright)\b`,
      String.raw`golangci-lint run|(?:bundle exec )?rubocop\b|dotnet build|terraform (?:plan|validate)\b|docker (?:compose )?build\b`,
      String.raw`(?:shellcheck|hadolint|yamllint|actionlint|tflint|ktlint|detekt|swiftlint(?: lint)?|pre-commit run)\b`,
      String.raw`make(?: (?:build|lint|all))?$|cargo (?:build|check|clippy)|go (?:build|vet)`,
      String.raw`(?:\.?[/\\])?(?:mvnw?|gradlew?)(?:\.cmd|\.bat)?\b`
    ].join("|") + ")")
  ],
  ["search", new RegExp(`^(?:rg|grep|${GIT} grep)\\b`)],
  ["list", /^(?:ls|find|tree|fd)\b(?!.*\s-(?:exec|delete|ok|print0|printf)\b)/],
  ["table", /^(?:docker (?:ps|images|(?:container|image|volume|network) ls|compose ps)|kubectl get)\b(?!.*(?:-o|--output|--format)\b)/],
  [
    "logs",
    /^(?:docker (?:compose )?logs|kubectl logs|journalctl|gh run view\b.*--log(?:-failed)?|glab ci trace|(?:cat|tail|head)\b(?: -(?:n ?)?\d+)? \S+\.log)(?:\s|$)/
  ],
  [
    "github",
    /^(?:gh (?:(?:pr|issue|release|repo|run) view|pr checks|run watch)|glab (?:mr|issue|release|repo) view)\b(?!.* (?:--json|--web|-w|--jq|-q|--template|-t)\b)/
  ],
  [
    "json",
    /^(?:(?:gh|glab) api|gh\b.* --json|docker(?: \w+)? inspect|kubectl\b.* (?:-o|--output)[ =]?json|aws|az|gcloud\b.* --format[ =]json|npm\b.* --json)\b/
  ]
], RUN_KINDS = /* @__PURE__ */ new Set(["test", "build", "install"]);
function kindOf({ commands, whole }) {
  if (!whole || commands.length === 0)
    return null;
  let kinds = commands.map(({ text, cut }) => {
    let kind = KIND_PATTERNS.find(([, re]) => re.test(text))?.[0] ?? null;
    return cut && RUN_KINDS.has(kind) ? null : kind;
  });
  return kinds.includes(null) ? null : kinds.every((k) => k === kinds[0]) ? kinds[0] : kinds.every((k) => RUN_KINDS.has(k)) ? "test" : null;
}
function classifyCommand(command) {
  return kindOf(printedCommands(command));
}
var FOREIGN_FRAME = /^\s*at .*(?:node:internal|node_modules|\(node:|java\.base|org\.junit|org\.apache\.maven|jdk\.internal|org\.springframework)|^\s+at (?:node:|async Promise\.all)|^\s+(?:async )?[\w$<][\w$.<>[\] ]* \((?:node:[a-z]|[^()]*[\\/]node_modules[\\/])/, NPM_BANNER = /^> \S+(?:@\S+)? (?!.*\bFAILED$)\S+|^npm notice/, PASSING_TEST = /^\s*(?:✔|✓|√|☑)\s|^\s*ok \d+\b|^\s*PASS\b|^\s*--- PASS|^\s*=== (?:RUN|PAUSE|CONT)|\bPASSED\b(?!.*FAILED)|^test .* \.\.\. ok$|^\[INFO\]\s*(?:$|-+|Tests run:.*Failures: 0, Errors: 0.*-- in|Running )|^\s*# Subtest:|^\s*1\.\.\d+$|^ {2,}(?:duration_ms|type): /, TAP_NOISE = /^TAP version \d+$|^(?:#|ℹ) (?:suites|cancelled|skipped|todo) 0$|^\s+(?:failureType: 'testCodeFailure'|code: 'ERR_ASSERTION'|name: 'AssertionError')$/, PYTEST_START = /^=+ test session starts =+$/, PYTEST_HEADER = /^(?:=+ test session starts =+|platform \S+ -- Python .*|(?:cachedir|rootdir|configfile|testpaths|plugins|asyncio): .*|(?:collecting \.\.\. ?)?(?:collected \d+ items?)?)$/, PYTEST_PROGRESS = /^(?:\S+\.py )?[.FEsxX]+\s+\[\s*\d+%\]$/, CARGO_NOISE = /^\s*(?:Finished `\w+` profile .*|Running (?:unittests )?\S+ \(.*|Doc-tests \S+|Compiling \S+ v.*)$|^running \d+ tests?$|^test \S+(?: - should panic)? \.\.\. (?:ok|FAILED)$|^test result: ok\. 0 passed; 0 failed; 0 ignored;|^note: run with `RUST_BACKTRACE/, RULER = /^([=_])\1{3,} (.+?) \1{3,}$/;
function compactTests(all) {
  let pytest = all.some((l) => PYTEST_START.test(l)), cargo = all.some((l) => l.startsWith("test result: ")), lines = all.filter((l) => !TAP_NOISE.test(l) && !PYTEST_PROGRESS.test(l) && !(pytest && PYTEST_HEADER.test(l)) && !(cargo && CARGO_NOISE.test(l))).map((l) => l.startsWith("test result: ") ? l.replace(/; 0 (?:ignored|measured|filtered out)/g, "") : l.replace(RULER, "$1$1$1 $2 $1$1$1")), out = [], skippingYaml = !1, lastWasPassing = !1;
  for (let line of lines) {
    if (skippingYaml) {
      /^\s*\.\.\.$/.test(line) && (skippingYaml = !1);
      continue;
    }
    if (lastWasPassing && /^\s*---$/.test(line)) {
      skippingYaml = !0;
      continue;
    }
    lastWasPassing = /^\s*ok \d+\b/.test(line), !(PASSING_TEST.test(line) || FOREIGN_FRAME.test(line) || NPM_BANNER.test(line)) && (line !== "" || out.length > 0 && out[out.length - 1] !== "") && out.push(line);
  }
  return out;
}
function groupByFile(lines) {
  let re = /^(\S[^():]*?(?:\.\w+))(?:\((\d+),(\d+)\)|:(\d+)(?::(\d+))?)\s*[:-]\s?(.*)$/, groups = /* @__PURE__ */ new Map(), order = [];
  for (let line of lines) {
    let m = re.exec(line);
    if (!m) {
      order.push(line);
      continue;
    }
    let at = m[2] ? `${m[2]}:${m[3]}` : m[5] ? `${m[4]}:${m[5]}` : m[4], rows = groups.get(m[1]);
    rows || (groups.set(m[1], rows = []), order.push({ file: m[1] }));
    let row = `  ${at} ${m[6].trim()}`;
    rows.includes(row) || rows.push(row);
  }
  return order.flatMap((o) => typeof o == "string" ? [o] : [o.file, ...groups.get(o.file) ?? []]);
}
var BUILD_NOISE = /^\s*(?:transforming|rendering chunks|computing gzip size|Download(?:ing|ed)?\b|Progress|(?:Compiling|Checking|Fresh) \S+ v|Updating \S+ index|Blocking waiting for file lock|go: downloading |Determining projects to restore|Restored \S+\.csproj|All projects are up-to-date for restore|#\d+ (?:sha256:|extracting|transferring|DONE|CACHED|\.\.\.)|=> => |\S+: (?:Refreshing state|Reading|Read complete)|\[INFO\]\s*(?:$|-+))/;
function compactBuild(lines) {
  return groupByFile(lines.filter((l) => !BUILD_NOISE.test(l) && !NPM_BANNER.test(l) && !FOREIGN_FRAME.test(l) && !PASSED_HOOK.test(l)));
}
function compactInstall(lines) {
  return lines.filter((l) => l !== "" && !NPM_BANNER.test(l) && !/^\s*(?:Collecting|Downloading|Using cached|Requirement already satisfied|Progress|Preparing|Resolving|━)|looking for funding|npm fund|^\s*\d+ packages are looking/.test(l));
}
var SKIP_INSIDE = /(?:^|\/)(node_modules|\.git|\.venv|venv|__pycache__|\.next|\.gradle)\//, MAX_LISTED = 400, fileSize = (bytes) => bytes < 1024 ? `${bytes}` : bytes < 1048576 ? `${Math.round(bytes / 1024)}K` : `${(bytes / 1048576).toFixed(1)}M`;
function pathsOfFolders(lines) {
  if (!lines.some((l) => l.endsWith(":")) || !lines.every((l) => /^[^\s:*]*:?$/.test(l)))
    return null;
  let dir = "";
  return lines.flatMap((l) => l.endsWith(":") ? (dir = `${l.slice(0, -1).replace(/\/$/, "")}/`, []) : l ? [dir + l] : []);
}
var LS_ROW = /^([dlcbps-])[rwxsStT-]{9}[.+@]?\s+\d+\s+\S+\s+\S+\s+(\d+)\s+\S+\s+\d+\s+[\d:]+\s(.+)$/;
function compactRows(lines) {
  return lines.flatMap((l, i) => {
    if (/^total \d+/.test(l) && (LS_ROW.test(lines[i + 1] ?? "") || lines.length === 1))
      return [];
    let m = LS_ROW.exec(l);
    return m ? /^\.\.?\/?$/.test(m[3]) ? [] : [m[1] === "d" ? `${m[3].replace(/\/$/, "")}/` : `${m[3]} ${fileSize(Number(m[2]))}`] : [l];
  });
}
var LIST_MESSAGE = /^(?:warning|error|fatal|hint|find|ls|fd|tree|\[fd error\]): /;
function compactList(command, all) {
  let messages = all.filter((l) => LIST_MESSAGE.test(l)), printed = all.filter((l) => !LIST_MESSAGE.test(l)), lines = pathsOfFolders(printed) ?? printed;
  if (lines.some((l) => LS_ROW.test(l)))
    return compactRows(all);
  if (lines.some((l) => l !== "" && !/^[\w@./][^\s:*]*\/|^\.?[\w.@-]+$/.test(l)))
    return all;
  let hidden = /* @__PURE__ */ new Map(), names = lines.filter((l) => {
    let generated = SKIP_INSIDE.exec(l);
    if (!generated)
      return l !== "";
    let at = l.slice(0, generated.index + generated[0].length);
    return hidden.set(at, (hidden.get(at) ?? 0) + 1), !1;
  }), out = [...tidyGit(command, messages), ...foldPaths(names.slice(0, MAX_LISTED))];
  for (let [dir, n] of hidden)
    out.push(`${dir}: ${n} entries`);
  return names.length > MAX_LISTED && out.push(`(${names.length - MAX_LISTED} more)`), out;
}
var DROPPED_COLUMNS = /* @__PURE__ */ new Set(["COMMAND", "CREATED"]);
function compactTable(lines) {
  let header = lines[0] ?? "", heads = Array.from(header.matchAll(/\S+(?: \S+)*/g), (m) => ({ name: m[0], at: m.index }));
  return heads.length < 2 || header !== header.toUpperCase() ? lines : lines.map((l) => heads.map((h, i) => DROPPED_COLUMNS.has(h.name) ? null : l.slice(h.at, heads[i + 1]?.at).trim() || "-").filter((c) => c !== null).join("  "));
}
var logShape = (line) => line.replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d\S*|\b\d\d:\d\d:\d\d(?:[.,]\d+)?/g, "#").replace(/\b(?:[0-9a-f]{8,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\b/gi, "#").replace(/\b\d+(?:\.\d+)?\s?(?:ms|s|us|kB|KB|MB|B)\b|\b\d+\.\d+\b|\b\d{4,}\b/g, "#"), LOG_WINDOW = 12;
function compactLogs(lines) {
  let out = [], recent = /* @__PURE__ */ new Map();
  for (let line of lines) {
    let shape = logShape(line), seen = line === "" ? void 0 : recent.get(shape);
    if (seen) {
      seen.n++, recent.delete(shape), recent.set(shape, seen);
      continue;
    }
    let entry = { line, n: 1 };
    out.push(entry), recent.set(shape, entry), recent.size > LOG_WINDOW && recent.delete(recent.keys().next().value);
  }
  return out.map(({ line, n }) => n > 1 ? `${line} (x${n} alike)` : line);
}
var MATCH = /^((?:[A-Za-z]:)?(?=[^:]*[./])[^\s:*?"<>|]+):(\d+:[^]*)$/;
function groupMatches(lines) {
  let out = [], rows = lines.map((l) => MATCH.exec(l));
  return rows.forEach((m, i) => {
    if (!m)
      return out.push(lines[i]);
    let again = rows[i - 1]?.[1] === m[1];
    if (!again && rows[i + 1]?.[1] !== m[1])
      return out.push(lines[i]);
    again || out.push(m[1]), out.push(` ${m[2]}`);
  }), out;
}
var LONG_LINE = 1e3;
function cutLongLine(line) {
  return line.length <= LONG_LINE || (line.match(/ /g)?.length ?? 0) / line.length > 0.12 ? line : `${line.slice(0, 400)} [... ${line.length - 550} characters ...] ${line.slice(-150)}`;
}
var PATH_ROW = /^(?=\S*\/[^\s/])((?:[A-Za-z]:\/|~?\/|(?:\.\.?\/)+)?[\w@.([+-][^\s:*?"'<>|`,;={}]*)$/, LISTS_PATHS = new RegExp(`\\b(?:find|fd|${GIT} ls-(?:files|tree))\\s|\\b(?:rg|grep)\\b.*\\s(?:-\\w*l\\w*|--files\\S*)\\s|--name-only\\b`);
function compactMixed(command, printed) {
  let lines = printed;
  /\b(?:git|yadm)\s/.test(command) && (lines = tidyGit(command, lines)), /\bgh run view\b.*--log/.test(command) && (lines = plainCiLog(lines)), LISTS_PATHS.test(command) && (lines = onRuns(lines, PATH_ROW, (rows) => foldPaths(rows.map((r) => r[1]), { keepOrder: !0 }), 3)), /\b(?:grep|rg)\b/.test(command) && (lines = groupMatches(lines));
  let grouped = lines.length;
  /\bls\s+-\w*l/.test(command) && (lines = compactRows(lines));
  let cut = lines.map(cutLongLine);
  return { lines: cut, complete: lines.length === grouped && cut.every((l, i) => l === lines[i]) };
}
var LAYOUT_KINDS = /* @__PURE__ */ new Set(["git", "git-status", "git-log", "git-diff", "search", "list"]), LEFT_OUT = /^\(\d+ (?:more|lines? (?:of a generated file )?left out)\)$|: \d+ entries$/;
function compactKind(kind, command, printed) {
  if (kind === "json") {
    let json = compactJson(command, printed.join(`
`));
    return json ? { lines: [json.text], complete: json.complete } : { lines: printed, complete: !0 };
  }
  let exact = () => printed.flatMap(plainLines), clean = () => cleanLines(printed.join(`
`)), lines = kind === "mixed" ? printed : {
    test: () => capLines(collapseRepeats(compactTests(clean()))),
    build: () => capLines(collapseRepeats(compactBuild(clean()))),
    install: () => capLines(collapseRepeats(compactInstall(clean()))),
    git: () => compactGit(command, exact()),
    "git-status": () => compactGitStatus(command, exact()),
    "git-log": () => compactGitLog(command, exact()),
    "git-diff": () => compactGitDiff(command, exact()),
    github: () => compactGitHub(command, clean()),
    search: () => groupMatches(exact()),
    // every match is kept
    list: () => compactList(command, clean()),
    table: () => compactTable(clean()),
    // A CI log is mostly the output of tests and builds.
    logs: () => capLines(compactLogs(/^(?:gh|glab)\b/.test(command) ? compactTests(plainCiLog(clean())) : clean()))
  }[kind](), complete = LAYOUT_KINDS.has(kind) && !lines.some((l) => LEFT_OUT.test(l)) && !(kind === "git-log" && hasBodies(printed, lines)) && !(kind === "list" && printed.some((l) => LS_ROW.test(l)));
  return { lines, complete };
}
var hasBodies = (printed, short) => !short.some((l) => l.startsWith("commit ")) && printed.filter((l) => /^ {4}\S/.test(l)).length > short.length;
function applyFilters({ commands, whole }, lines, filters) {
  let step = { lines, complete: !0, name: null };
  for (let f of filters) {
    let n = commands.filter((c) => matchesCommand(f, c.text)).length, all = whole && n > 0 && n === commands.length;
    if (!all && !(n > 0 && f.anywhere))
      continue;
    let after = filterLines(f, step.lines, !all);
    if ((after.length !== step.lines.length || after.some((l, i) => l !== step.lines[i])) && (step = { lines: after, complete: step.complete && !!f.quiet, name: step.name ?? f.name }), all)
      break;
  }
  return step;
}
function worthIt(kind, complete, length, gain) {
  return complete ? length >= MIN_LAYOUT_CHARS && (gain >= 100 || gain >= 40 && gain > length * 0.15) : length >= MIN_CHARS && (kind ? gain > length * 0.15 : gain >= 400);
}
function compressOutput(command, raw, own = []) {
  let script = printedCommands(command), kind = kindOf(script), same = { kind, text: raw, changed: !1, complete: !0 };
  if (own.some((f) => f.raw && script.commands.some((c) => matchesCommand(f, c.text))))
    return same;
  let source = raw.replace(/\r+\n/g, `
`), mine = applyFilters(script, source.split(`
`), own), builtIn = applyFilters(script, mine.lines, BUILT_IN_FILTERS.filter((f) => !own.some((o) => o.name === f.name))), step = kind ? compactKind(kind, command, builtIn.lines) : compactMixed(command, builtIn.lines), joined = step.lines.join(`
`), shown = (kind ? joined.replace(/^(?:[ \t]*\n)+/, "").trimEnd() : joined) || "(no output besides progress and passing results)", complete = mine.complete && builtIn.complete && step.complete, gain = source.length - shown.length;
  return !(kind === "list" && complete && source.length >= MIN_CHARS && step.lines.length < builtIn.lines.length / 2) && (gain <= 0 || !mine.name && !worthIt(kind, complete, source.length, gain)) ? same : { kind: mine.name ?? kind ?? builtIn.name ?? "mixed", text: shown, changed: !0, complete };
}
export {
  BUILT_IN_FILTERS2 as BUILT_IN_FILTERS,
  UnsupportedScript,
  classifyCommand,
  compressOutput,
  failedTests,
  filterLines2 as filterLines,
  matchesCommand2 as matchesCommand,
  printedCommands2 as printedCommands,
  splitScript
};
