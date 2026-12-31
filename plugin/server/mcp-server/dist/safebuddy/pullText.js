// packages/mcp-server/dist/safebuddy/pullText.js
import { holeName, topicName } from "./names.js";
var PULL_MARKER = "<!-- safebuddy-pull-request -->", MAX_SHOWN = 20, MAX_ANSWER = 600, longest = (text, of) => Math.max(0, ...[...text.matchAll(of)].map((m) => m[0].length)), code = (text) => {
  let line = text.replace(/\s+/g, " ").slice(0, 300), ticks = "`".repeat(longest(line, /`+/g) + 1);
  return ticks.length > 1 ? `${ticks} ${line} ${ticks}` : `${ticks}${line}${ticks}`;
}, block = (text) => {
  let ticks = "`".repeat(Math.max(3, longest(text, /`+/g) + 1));
  return `${ticks}text
${text.length > MAX_ANSWER ? `${text.slice(0, MAX_ANSWER)} ...` : text}
${ticks}`;
}, words = (text) => {
  let parts = text.replace(/\s+/g, " ").split("`"), plain = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/[\\[\]*_~|#!]/g, "\\$&").replace(/@/g, "@\u200B").replace(/:\/\//g, ":\u200B//").replace(/www\./gi, "$&\u200B");
  return parts.length % 2 === 0 ? plain(parts.join("'")) : parts.map((p, i) => i % 2 ? code(p) : plain(p)).join("");
}, sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}.`, plural = (n, what) => `${n} ${what}${n === 1 ? "" : "s"}`, place = (f) => `${code(f.page)}${f.file ? f.page.includes(f.file) ? f.line ? `, line ${f.line}` : "" : ` in ${code(`${f.file}${f.line ? `:${f.line}` : ""}`)}` : ""}`;
function hole(f) {
  let p = f.proof;
  return [
    `### ${holeName(f.check)}`,
    place(f),
    words(sentence(f.reason)),
    ...p ? [`**Proof:** ${words(p.as)} sent ${code(p.request)} and got status ${p.status}${p.answer ? ":" : "."}`, ...p.answer ? [block(p.answer)] : []] : [],
    ...p?.rightUser ? [`To compare: ${words(p.rightUser)}.`] : []
  ].join(`

`);
}
var few = (all, show, between) => [...all.slice(0, MAX_SHOWN).map(show), ...all.length > MAX_SHOWN ? [`... and ${all.length - MAX_SHOWN} more`] : []].join(between), lines = (all) => few(all, (f) => `- ${topicName(f.check)}, ${place(f)}: ${words(f.reason)}`, `
`);
function pullText(r) {
  let holes = r.opened.length + r.maybeOld.length, title = {
    BLOCKED: `this pull request ${r.opened.length > 0 ? "opens" : "has"} ${plural(r.opened.length || holes, "security hole")}`,
    "NO NEW HOLE": "no new hole was proven",
    "NOT CHECKED": "this pull request could not be checked"
  }[r.verdict], parts = [
    PULL_MARKER,
    `## SafeBuddy: ${title}`,
    `**${r.verdict}.** ${r.attacked ? `Both versions of the app were attacked in the same way: ${plural(r.checks, "check")}, and ${r.notChecked} of them could not run.` : "Only keys and libraries were compared."} Compared ${code(r.base.slice(0, 7))} with ${code(r.head.slice(0, 7))}.`
  ];
  if (r.problem) {
    let [first, ...rest] = r.problem.split(`
`);
    parts.push(`The app was not attacked: ${words(first)}`, ...rest.length > 0 ? [block(rest.join(`
`))] : []);
  }
  return r.opened.length > 0 && parts.push(few(r.opened, hole, `

`)), r.maybeOld.length > 0 && parts.push("## Proven, but maybe not new", "The version before could not be tested for these.", few(r.maybeOld, hole, `

`)), holes > 0 && parts.push("In Claude, on this branch: *Use SafeBuddy on this project and fix these holes.* If one of them is meant to be open, a person can still merge."), r.possible.length > 0 && parts.push("### A person should look at these", lines(r.possible)), r.lost.length > 0 && parts.push("### No longer tested", "These could be tested before this change:", lines(r.lost)), r.closed.length > 0 && parts.push(`### Closed or gone

${few(r.closed, (f) => `- ${topicName(f.check)}, ${place(f)}`, `
`)}`), r.stillOpen > 0 && parts.push(`${plural(r.stillOpen, "hole")} ${r.stillOpen === 1 ? "was" : "were"} open before this change and still ${r.stillOpen === 1 ? "is" : "are"}. They are not described here, because others may read this. To see them, run SafeBuddy on your computer.`), r.notes.length > 0 && parts.push(r.notes.map((n) => n.includes(`
`) ? block(n) : words(n)).join(`

`)), parts.push(`<details><summary>What SafeBuddy cannot check yet</summary>

${[...r.attacked ? [] : ["everything that needs the running app"], ...r.notCovered].map((n) => `- ${words(n)}`).join(`
`)}

</details>`), `${parts.join(`

`)}
`;
}
export {
  PULL_MARKER,
  pullText
};
