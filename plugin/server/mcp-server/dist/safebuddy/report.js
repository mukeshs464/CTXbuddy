// packages/mcp-server/dist/safebuddy/report.js
import fs from "node:fs";
import path from "node:path";
import { SECURITY_RESULTS, SEVERITIES } from "../../../contract/dist/index.js";
import { ensurePerfDir } from "../devbuddy.js";
import { savedReports } from "./saved.js";
function saveReport(repoPath, report) {
  let file = path.join(ensurePerfDir(repoPath, "security"), `${report.runId}.json`);
  return fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}
`, "utf-8"), path.relative(repoPath, file);
}
function latestCheck(repoPath, cause) {
  let kind = cause?.split(":")[0];
  for (let r of savedReports(repoPath, ["check", "code"]))
    if (!kind || r.findings.some((x) => x.cause.split(":")[0] === kind))
      return r;
  return null;
}
var RANK = { high: 0, medium: 1, low: 2 }, rank = (f) => RANK[f.severity ?? "high"], label = (f) => `[${f.severity ?? "high"}]`;
function bySeverity(findings) {
  let holes = findings.filter((f) => f.result === "HOLE PROVEN"), parts = SEVERITIES.map((s) => [holes.filter((f) => (f.severity ?? "high") === s).length, s]).filter(([n]) => n > 0);
  return parts.length > 0 ? ` (${parts.map(([n, s]) => `${n} ${s}`).join(", ")})` : "";
}
function causesOf(findings) {
  let by = /* @__PURE__ */ new Map();
  for (let f of findings)
    f.result === "HOLE PROVEN" && by.set(f.cause, [...by.get(f.cause) ?? [], f]);
  return [...by].map(([cause, holes]) => ({ cause, holes: holes.sort((a, b) => rank(a) - rank(b)) })).sort((a, b) => rank(a.holes[0]) - rank(b.holes[0]) || b.holes.length - a.holes.length);
}
var place = (f) => f.file && f.line ? ` (${f.file}:${f.line})` : "", isPage = (f) => /^[A-Z]+ \//.test(f.page), SHOWN = 5, some = (items) => items.length > SHOWN ? `${items.slice(0, SHOWN).join(", ")} and ${items.length - SHOWN} more` : items.join(", ");
function byReason(findings) {
  let by = /* @__PURE__ */ new Map();
  for (let f of findings)
    by.set(f.reason, [...by.get(f.reason) ?? [], `${f.page} (${f.check})`]);
  return [...by].sort((a, b) => b[1].length - a[1].length).map(([reason, pages]) => `- ${pages.length} x ${reason}: ${some(pages)}`);
}
function reportText(report, history) {
  let { findings } = report, lines = [
    `SafeBuddy checked commit ${report.commit.slice(0, 7)}: ${report.access.length} pages, ${findings.length} checks.`,
    SECURITY_RESULTS.map((r) => `${r}: ${findings.filter((f) => f.result === r).length}${r === "HOLE PROVEN" ? bySeverity(findings) : ""}`).join(" | ")
  ], causes = causesOf(findings);
  if (causes.length > 0) {
    lines.push("", "Proven holes, by cause. Get the fix packet of one with security_fix_packet:");
    for (let { cause, holes } of causes) {
      lines.push(`- ${cause}`);
      for (let f of holes) {
        let h = history?.holes.find((x) => x.id === f.id), past = h?.state === "accepted" ? ` [accepted: ${h.acceptedBecause}]` : h && h.cameBack > 0 ? " [CAME BACK after it was closed]" : "";
        lines.push(`    ${label(f)} ${f.page}${place(f)}: ${f.reason}. Hole ${f.id}${past}`);
      }
    }
  } else
    lines.push("", "No hole was proven. That covers only the checks below; it does not mean that the app is safe.");
  ((result, title) => {
    let mine = findings.filter((f) => f.result === result), past = (f) => {
      let h = history?.holes.find((x) => x.id === f.id);
      return h?.state === "accepted" ? ` [accepted: ${h.acceptedBecause}]` : "";
    }, shown = mine.sort((a, b) => rank(a) - rank(b));
    mine.length > 0 && lines.push("", title, ...shown.map((f) => `- ${f.severity ? `${label(f)} ` : ""}${f.page}, ${f.check}: ${f.reason}. Id ${f.id}${past(f)}`));
  })("POSSIBLE", "Possible holes, for a person to judge:");
  let fine = findings.filter((f) => f.result === "SAFE" && !isPage(f));
  fine.length > 0 && lines.push("", "Fine, for the project as a whole:", ...fine.map((f) => `- ${f.page}, ${f.check}: ${f.reason}`));
  let open = findings.filter((f) => f.result === "NOT CHECKED");
  open.length > 0 && lines.push("", "Not checked (every page is in the saved report):", ...byReason(open));
  let unclear = report.access.filter((a) => !a.sure);
  return unclear.length > 0 && lines.push("", "Ask the person who may use these pages (the code does not say):", `- ${some(unclear.map((a) => a.page))}`), lines.push("", "Not covered by this version yet:", ...report.notCovered.map((n) => `- ${n}`)), report.notes.length > 0 && lines.push("", ...report.notes), lines.join(`
`);
}
function proofText(report, tries, max) {
  let p = report.proof;
  if (!p)
    return "This report holds no proof.";
  let next = {
    CLOSED: "Run security_check on the fixed version when all causes are done: a fix can open a new hole.",
    "STILL OPEN": "Fix the cause, not the one request that was shown.",
    "BROKE SOMETHING": "Keep the hole closed, and give normal users back what they had.",
    "NOT PROVEN": "Read the reason; do not call this fixed."
  }[p.verdict], stop = p.verdict !== "CLOSED" && tries >= max ? `This was try ${tries} of ${max}. Stop here and show the person what was tried.` : next;
  return [`${p.verdict}: ${p.ref}, ${p.cause}`, ...p.reasons.map((r) => `- ${r}`), `Project tests: ${p.tests}`, ...report.notes, "", stop].join(`
`);
}
export {
  causesOf,
  latestCheck,
  proofText,
  reportText,
  saveReport
};
