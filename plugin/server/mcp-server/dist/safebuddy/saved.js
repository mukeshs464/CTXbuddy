// packages/mcp-server/dist/safebuddy/saved.js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { securityReportSchema } from "../../../contract/dist/index.js";
import { cliCommand, PERF_DIR } from "../devbuddy.js";
import { ofCode } from "./code/look.js";
import { CONFIG_NAME } from "./config.js";
import { readHistory } from "./history.js";
import { CHECK_NAMES } from "./names.js";
var MAX_FIXES = 50, MAX_BYTES = 20 * 1024 * 1024, timeIn = (name) => name.replace(/^\w+-/, "");
function read(file) {
  try {
    if (fs.statSync(file).size > MAX_BYTES)
      return null;
    let r = securityReportSchema.safeParse(JSON.parse(fs.readFileSync(file, "utf-8")));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
function* savedReports(repoPath, kinds) {
  let dir = path.join(repoPath, PERF_DIR, "security"), names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".json") && kinds.some((k) => n.startsWith(`${k}-`)));
  } catch {
    return;
  }
  for (let name of names.sort((a, b) => timeIn(b).localeCompare(timeIn(a)))) {
    let report = read(path.join(dir, name));
    report && (yield report);
  }
}
var when = ({ createdAt, commit }) => ({ createdAt, commit });
function readSecurity(repoPath) {
  let first = (kind) => {
    for (let r of savedReports(repoPath, [kind]))
      return r;
    return null;
  }, full = first("check"), code = first("code"), newer = code && (!full || code.createdAt > full.createdAt) ? code : null, fixes = [];
  for (let r of savedReports(repoPath, ["proof"]))
    if (r.proof && fixes.push({ ...r.proof, ...when(r), notes: r.notes }), fixes.length === MAX_FIXES)
      break;
  let git = spawnSync("git", ["rev-parse", "--verify", "--quiet", "HEAD"], { cwd: repoPath, encoding: "utf-8", windowsHide: !0 });
  return {
    repoPath,
    command: cliCommand("safebuddy"),
    configured: fs.existsSync(path.join(repoPath, CONFIG_NAME)),
    openCommit: git.status === 0 ? git.stdout.trim() : null,
    attacked: full ? { ...when(full), pages: full.access.length } : null,
    read: newer ? when(newer) : null,
    // For what is read from the code, a look at only the code has the newer answer.
    findings: [...(full?.findings ?? []).filter((f) => !newer || !ofCode(f)), ...newer?.findings ?? []],
    unclear: (full?.access ?? []).filter((a) => !a.sure).map((a) => a.page),
    notCovered: (full ?? newer)?.notCovered ?? [],
    notes: [.../* @__PURE__ */ new Set([...full?.notes ?? [], ...newer?.notes ?? []])],
    holes: readHistory(repoPath).holes,
    fixes,
    names: CHECK_NAMES
  };
}
export {
  readSecurity,
  savedReports
};
