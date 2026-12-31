// packages/mcp-server/dist/safebuddy/history.js
import fs from "node:fs";
import path from "node:path";
import { ensurePerfDir, PERF_DIR } from "../devbuddy.js";
var MAX_TRIES = 3, NAME = "history.json";
function readHistory(repoPath) {
  try {
    let h = JSON.parse(fs.readFileSync(path.join(repoPath, PERF_DIR, "security", NAME), "utf-8"));
    return { holes: h.holes ?? [], tries: h.tries ?? {} };
  } catch {
    return { holes: [], tries: {} };
  }
}
function writeHistory(repoPath, h) {
  fs.writeFileSync(path.join(ensurePerfDir(repoPath, "security"), NAME), `${JSON.stringify(h, null, 2)}
`, "utf-8");
}
function withReport(old, report) {
  let holes = new Map(old.holes.map((h) => [h.id, { ...h }]));
  for (let f of report.findings) {
    let known = holes.get(f.id);
    if (f.result === "HOLE PROVEN") {
      if (!known) {
        holes.set(f.id, { id: f.id, check: f.check, page: f.page, state: "open", firstSeen: report.createdAt, lastSeen: report.createdAt, cameBack: 0 });
        continue;
      }
      known.state === "closed" && (known.cameBack++, known.state = "open"), known.lastSeen = report.createdAt;
    } else known?.state === "open" && (f.result === "SAFE" || f.result === "DOESN'T APPLY") && (known.state = "closed");
  }
  for (let check of ["leaked-key", "old-library"]) {
    let mine = report.findings.filter((f) => f.check === check);
    if (!(mine.length === 0 || mine.some((f) => f.result === "NOT CHECKED")))
      for (let h of holes.values())
        h.check === check && h.state === "open" && !mine.some((f) => f.id === h.id) && (h.state = "closed");
  }
  return { ...old, holes: [...holes.values()] };
}
function withTry(old, cause, verdict) {
  return { ...old, tries: { ...old.tries, [cause]: verdict === "CLOSED" ? [] : [...old.tries[cause] ?? [], verdict] } };
}
function accept(repoPath, id, why, report) {
  if (!why.trim())
    throw new Error("Say why this hole is accepted.");
  let h = readHistory(repoPath), hole = h.holes.find((x) => x.id === id), possible = report?.findings.find((f) => f.id === id && f.result === "POSSIBLE");
  if (!hole && possible && report && (hole = { id, check: possible.check, page: possible.page, state: "accepted", firstSeen: report.createdAt, lastSeen: report.createdAt, cameBack: 0 }, h.holes.push(hole)), !hole)
    throw new Error(`No hole with the id ${id}. Known: ${h.holes.map((x) => x.id).join(", ") || "none"}.`);
  return hole.state = "accepted", hole.acceptedBecause = why.trim(), writeHistory(repoPath, h), hole;
}
export {
  MAX_TRIES,
  accept,
  readHistory,
  withReport,
  withTry,
  writeHistory
};
