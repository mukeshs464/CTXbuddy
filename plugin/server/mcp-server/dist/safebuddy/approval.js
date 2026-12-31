// packages/mcp-server/dist/safebuddy/approval.js
import fs from "node:fs";
import path from "node:path";
import { cliCommand, ensurePerfDir, PERF_DIR } from "../devbuddy.js";
import { approvalKey } from "./config.js";
var SECURITY_APPROVAL_FILE = path.join(PERF_DIR, "security-approval.json"), MAX_HOURS = 72;
function askForSecurityApproval(repoPath) {
  return `Ask the person to run this in their own terminal: \`${cliCommand(`safebuddy approve "${path.resolve(repoPath)}"`)}\``;
}
function checkSecurityApproval(repoPath, cfg, now = /* @__PURE__ */ new Date()) {
  let ask = askForSecurityApproval(repoPath), saved;
  try {
    saved = JSON.parse(fs.readFileSync(path.join(repoPath, SECURITY_APPROVAL_FILE), "utf-8")) ?? {};
  } catch {
    return `A person has to allow attacks on this app first. ${ask}`;
  }
  return Date.parse(String(saved.expiresAt)) > now.getTime() ? saved.key !== approvalKey(cfg) ? `The start command, test database or environment changed since the approval. ${ask}` : null : `The approval has expired. ${ask}`;
}
function mayAttack(repoPath, cfg, env = process.env) {
  return env.GITHUB_ACTIONS !== "true" ? checkSecurityApproval(repoPath, cfg) : env.RUNNER_ENVIRONMENT !== "github-hosted" ? "On GitHub, SafeBuddy attacks only on the computers that GitHub provides, never on your own runner." : cfg.onGitHub ? null : "Nobody allowed the attacks on GitHub yet. A person can do that with `onGitHub: true` in the safebuddy.yml of the main branch.";
}
function writeSecurityApproval(repoPath, cfg, hours, now = /* @__PURE__ */ new Date()) {
  if (!(hours > 0 && hours <= MAX_HOURS))
    throw new Error(`hours must be more than 0 and at most ${MAX_HOURS}`);
  let expiresAt = new Date(now.getTime() + hours * 36e5).toISOString();
  return ensurePerfDir(repoPath), fs.writeFileSync(path.join(repoPath, SECURITY_APPROVAL_FILE), `${JSON.stringify({ key: approvalKey(cfg), expiresAt, createdAt: now.toISOString() }, null, 2)}
`, "utf-8"), expiresAt;
}
export {
  SECURITY_APPROVAL_FILE,
  askForSecurityApproval,
  checkSecurityApproval,
  mayAttack,
  writeSecurityApproval
};
