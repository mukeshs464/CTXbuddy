// packages/mcp-server/dist/filtersCommand.js
import path from "node:path";
import { BUILT_IN_FILTERS, compressOutput, failedTests } from "../../compiler/dist/outputCompress.js";
import { cliCommand } from "./devbuddy.js";
import { filterFiles, parseFilters, PROJECT_FILE, setTrust, userFile } from "./filters.js";
var EXAMPLE = `filters:
  deploy:
    command: '^npm run deploy\\b'       # which commands; patterns go in single quotes
    drop: ['^uploading ', '^\\s*$']     # lines to leave out; error lines stay unless named here
    tests:
      - input: |
          uploading a.js
          live at https://shop.example
        expect: live at https://shop.example`, visible = (text) => (
  // eslint-disable-next-line no-control-regex
  text.replace(/\r\n/g, `
`).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "\uFFFD")
), plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`, indent = (text) => text.split(`
`).map((l) => `        ${l}`);
async function checkFilters(dir) {
  let out = [], ok = !0;
  for (let source of filterFiles(dir)) {
    let { filters, problems } = await parseFilters(source);
    out.push(`${source.file} (${source.project ? source.trusted ? "project, trusted" : "project, NOT TRUSTED and so not used" : "yours"})`);
    for (let f of filters) {
      let failed = failedTests(f), tests = f.tests?.length ?? 0, state = failed.length > 0 ? `${failed.length} of ${plural(tests, "test")} FAILED` : tests > 0 ? `${plural(tests, "test")} passed` : "no tests";
      out.push(`  ${f.name}: ${visible(f.command.source)} (${state})`);
      for (let t of failed)
        out.push("      expected:", ...indent(visible(t.expect.trim())), "      got:", ...indent(visible(t.got)));
      failed.length > 0 && (ok = !1);
    }
    for (let p of problems)
      out.push(`  PROBLEM ${visible(p)}`);
    problems.length > 0 && (ok = !1), source.trusted || out.push(`  Read it, then allow it: ${cliCommand(`filters trust "${path.dirname(source.file)}"`)}`);
  }
  return out.length === 0 && out.push(`No filters of your own yet. Write them in ${userFile()}, or in ${PROJECT_FILE} in a project to share them:`, "", EXAMPLE), out.push("", `Built in: ${BUILT_IN_FILTERS.map((f) => f.name).join(", ")}, and the rules for git, tests, builds, searches, lists and logs.`), { text: out.join(`
`), ok };
}
async function trustFilters(dir, trusted) {
  let source = filterFiles(dir).find((f) => f.project);
  if (!source)
    throw new Error(`filters: no ${PROJECT_FILE} in ${path.resolve(dir)} or above it`);
  if (await setTrust(source, trusted), !trusted)
    return `${source.file} is no longer used.`;
  let { problems } = await parseFilters(source);
  return [
    visible(source.text).trimEnd(),
    "",
    ...problems.map((p) => `PROBLEM ${visible(p)}`),
    `The file above now decides what Claude reads from these commands: ${source.file}`,
    `After any change it has to be allowed again. To take it back: ${cliCommand(`filters untrust "${path.dirname(source.file)}"`)}`
  ].join(`
`);
}
async function tryFilters(dir, command, raw) {
  let parsed = await Promise.all(filterFiles(dir).map(parseFilters)), result = compressOutput(command, raw, parsed.flatMap((p) => p.filters)), problems = parsed.flatMap((p) => p.problems), off = problems.length > 0 ? `. Switched off because of a mistake: ${visible(problems.join("; "))}` : "";
  if (!result.changed)
    return { text: raw, note: `Not changed: no rule makes this output shorter${off}` };
  let { countTokens } = await import("../../compiler/dist/tokenizer.js"), note = `${result.kind}: ${countTokens(raw)} -> ${countTokens(result.text)} tokens`;
  return { text: result.text, note: `${note}${result.complete ? "" : ", and one line that says where the full output is"}${off}` };
}
export {
  checkFilters,
  trustFilters,
  tryFilters
};
