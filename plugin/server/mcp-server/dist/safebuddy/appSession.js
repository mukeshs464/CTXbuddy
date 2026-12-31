// packages/mcp-server/dist/safebuddy/appSession.js
import { spawn } from "node:child_process";
import { stopTree } from "../appRun.js";
async function answers(url, init = {}, timeoutMs = 2e3) {
  try {
    let res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    return await res.arrayBuffer(), res;
  } catch {
    return null;
  }
}
async function startSession(o) {
  if (await answers(o.health))
    throw new Error(`port ${new URL(o.health).port} is in use`);
  let child = spawn(o.command, {
    cwd: o.cwd,
    env: o.env,
    shell: !0,
    stdio: o.onOutput ? ["ignore", "pipe", "pipe"] : "ignore",
    windowsHide: !0,
    detached: process.platform !== "win32"
  });
  child.stdout?.on("data", (c) => o.onOutput?.(String(c))), child.stderr?.on("data", (c) => o.onOutput?.(String(c)));
  let failed = !1;
  child.on("error", () => failed = !0);
  let until = Date.now() + o.readyTimeoutSeconds * 1e3;
  for (; !await answers(o.health); ) {
    if (failed || child.exitCode !== null || Date.now() > until)
      throw await stopTree(child), new Error("the app did not start");
    await new Promise((r) => setTimeout(r, 200));
  }
  return () => stopTree(child);
}
function runCommand(command, cwd, env, onOutput) {
  return new Promise((resolve) => {
    let child = spawn(command, { cwd, env, shell: !0, stdio: ["ignore", "pipe", "pipe"], windowsHide: !0 });
    child.stdout.on("data", (c) => onOutput(String(c))), child.stderr.on("data", (c) => onOutput(String(c))), child.on("error", () => resolve(127)), child.on("close", (code) => resolve(code ?? 1));
  });
}
export {
  answers,
  runCommand,
  startSession
};
