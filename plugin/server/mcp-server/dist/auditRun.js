// packages/mcp-server/dist/auditRun.js
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
var CLI = fileURLToPath(new URL("./cli.js", import.meta.url)), KEPT_MS = 10 * 6e4, kept = /* @__PURE__ */ new Map();
function readAudit(repo, days) {
  let key = `${days} ${repo}`, old = kept.get(key);
  if (old && Date.now() - old.at < KEPT_MS)
    return old.answer;
  let answer = promisify(execFile)(process.execPath, [CLI, "audit", repo, "--days", String(days), "--json"], { maxBuffer: 1 << 26, timeout: 12e4, windowsHide: !0 }).then(({ stdout }) => {
    let { chats: _chats, ...rest } = JSON.parse(stdout);
    return rest;
  });
  return answer.catch(() => kept.delete(key)), kept.set(key, { at: Date.now(), answer }), answer;
}
export {
  readAudit
};
