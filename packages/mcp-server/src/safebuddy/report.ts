import fs from "node:fs";
import path from "node:path";
import { SECURITY_RESULTS, securityReportSchema, type SecurityFinding, type SecurityReport } from "@ctx-compile/contract";
import { ensurePerfDir } from "../devbuddy.js";
import type { History } from "./history.js";

export function saveReport(repoPath: string, report: SecurityReport): string {
  const file = path.join(ensurePerfDir(repoPath, "security"), `${report.runId}.json`);
  fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`, "utf-8");
  return path.relative(repoPath, file);
}

/** The newest full check, or null. */
export function latestCheck(repoPath: string): SecurityReport | null {
  const dir = ensurePerfDir(repoPath, "security");
  for (const f of fs.readdirSync(dir).filter((n) => /^check-.*\.json$/.test(n)).sort().reverse()) {
    try {
      const r = securityReportSchema.safeParse(JSON.parse(fs.readFileSync(path.join(dir, f), "utf-8")));
      if (r.success) return r.data;
    } catch {
      // half-written or edited by hand: look at the one before
    }
  }
  return null;
}

/** Proven holes by cause, most pages first. */
export function causesOf(findings: SecurityFinding[]): Array<{ cause: string; holes: SecurityFinding[] }> {
  const by = new Map<string, SecurityFinding[]>();
  for (const f of findings) if (f.result === "HOLE PROVEN") by.set(f.cause, [...(by.get(f.cause) ?? []), f]);
  return [...by].map(([cause, holes]) => ({ cause, holes })).sort((a, b) => b.holes.length - a.holes.length);
}

const place = (f: SecurityFinding) => (f.file ? ` (${f.file}:${f.line})` : "");

const SHOWN = 5;
const some = (items: string[]) => (items.length > SHOWN ? `${items.slice(0, SHOWN).join(", ")} and ${items.length - SHOWN} more` : items.join(", "));

/** One line for each reason with its pages. A large app has hundreds; the saved report has them all. */
function byReason(findings: SecurityFinding[]): string[] {
  const by = new Map<string, string[]>();
  for (const f of findings) by.set(f.reason, [...(by.get(f.reason) ?? []), `${f.page} (${f.check})`]);
  return [...by].sort((a, b) => b[1].length - a[1].length).map(([reason, pages]) => `- ${pages.length} x ${reason}: ${some(pages)}`);
}

export function reportText(report: SecurityReport, history?: History): string {
  const { findings } = report;
  const lines = [
    `SafeBuddy checked commit ${report.commit.slice(0, 7)}: ${report.access.length} pages, ${findings.length} checks.`,
    SECURITY_RESULTS.map((r) => `${r}: ${findings.filter((f) => f.result === r).length}`).join(" | "),
  ];
  const causes = causesOf(findings);
  if (causes.length > 0) {
    lines.push("", `Proven holes, by cause. Get the fix packet of one with security_fix_packet:`);
    for (const { cause, holes } of causes) {
      lines.push(`- ${cause}`);
      for (const f of holes) {
        const h = history?.holes.find((x) => x.id === f.id);
        const past = h?.state === "accepted" ? ` [accepted: ${h.acceptedBecause}]` : h && h.cameBack > 0 ? " [CAME BACK after it was closed]" : "";
        lines.push(`    ${f.page}${place(f)}: ${f.reason}. Hole ${f.id}${past}`);
      }
    }
  } else lines.push("", "No hole was proven. That covers only the checks below; it does not mean that the app is safe.");
  const list = (result: SecurityFinding["result"], title: string) => {
    const mine = findings.filter((f) => f.result === result);
    if (mine.length > 0) lines.push("", title, ...mine.map((f) => `- ${f.page}, ${f.check}: ${f.reason}`));
  };
  list("POSSIBLE", "Possible holes, for a person to judge:");
  const open = findings.filter((f) => f.result === "NOT CHECKED");
  if (open.length > 0) lines.push("", "Not checked (every page is in the saved report):", ...byReason(open));
  const unclear = report.access.filter((a) => !a.sure);
  if (unclear.length > 0) lines.push("", "Ask the person who may use these pages (the code does not say):", `- ${some(unclear.map((a) => a.page))}`);
  lines.push("", "Not covered by this version yet:", ...report.notCovered.map((n) => `- ${n}`));
  if (report.notes.length > 0) lines.push("", ...report.notes);
  return lines.join("\n");
}

export function proofText(report: SecurityReport, tries: number, max: number): string {
  const p = report.proof;
  if (!p) return "This report holds no proof.";
  const next = {
    CLOSED: "Run security_check on the fixed version when all causes are done: a fix can open a new hole.",
    "STILL OPEN": "Fix the cause, not the one request that was shown.",
    "BROKE SOMETHING": "Keep the hole closed, and give normal users back what they had.",
    "NOT PROVEN": "Read the reason; do not call this fixed.",
  }[p.verdict];
  const stop = p.verdict !== "CLOSED" && tries >= max ? `This was try ${tries} of ${max}. Stop here and show the person what was tried.` : next;
  return [`${p.verdict}: ${p.ref}, ${p.cause}`, ...p.reasons.map((r) => `- ${r}`), `Project tests: ${p.tests}`, ...report.notes, "", stop].join("\n");
}
