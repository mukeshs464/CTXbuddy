// packages/mcp-server/dist/runCommand.js
import fs from "node:fs";
import path from "node:path";
import { classifyCommand, matchesCommand, printedCommands } from "../../compiler/dist/outputCompress.js";
import { ownFilters } from "./filters.js";
function isWrappable(command, own = []) {
  let cmd = command.trim().replace(/\s+2>&1$/, "");
  if (!/^[\w@%+=:,./\\ -]+$/.test(cmd))
    return !1;
  let plain = printedCommands(cmd).commands[0]?.text ?? "", mine = own.filter((f) => matchesCommand(f, plain));
  if (mine.some((f) => f.raw))
    return !1;
  if (mine.some((f) => f.wrap))
    return !0;
  if (/(?:^|\s)(?:-w|--watch\S*|watch|--ui|(?:--)?serve\S*|dev|start)(?:\s|$)/.test(cmd) || /^(?:docker|terraform)\b/.test(cmd))
    return !1;
  let kind = classifyCommand(cmd);
  return kind === "test" || kind === "build" || kind === "github" && plain.startsWith("gh pr checks");
}
var hasBash = () => process.platform !== "win32" || shellFor() !== !0;
function shellFor() {
  let shell = process.env.SHELL;
  if (shell && /bash(?:\.exe)?$/i.test(shell) && path.isAbsolute(shell))
    return shell;
  let gitBash = process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "C:\\Program Files\\Git\\bin\\bash.exe";
  return process.platform === "win32" && fs.existsSync(gitBash) ? gitBash : !0;
}
async function runPlain(command, cwd, timeoutMs) {
  let { spawn, spawnSync } = await import("node:child_process"), chunks = [], timedOut = !1;
  return { code: await new Promise((resolve) => {
    let child = spawn(command, { cwd, shell: shellFor(), stdio: ["ignore", "pipe", "pipe"], windowsHide: !0, detached: timeoutMs !== void 0 && process.platform !== "win32" }), timer = timeoutMs ? setTimeout(() => {
      timedOut = !0, process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: !0, stdio: "ignore" }) : child.pid && process.kill(-child.pid, "SIGKILL");
    }, timeoutMs) : void 0;
    child.stdout.on("data", (d) => chunks.push(d)), child.stderr.on("data", (d) => chunks.push(d));
    let done = (c) => (clearTimeout(timer), resolve(c));
    child.on("error", (err) => {
      chunks.push(Buffer.from(`${err.message}
`)), done(127);
    }), child.on("close", (c) => done(c ?? 1));
  }), raw: Buffer.concat(chunks).toString("utf-8"), timedOut };
}
async function runCommand(command, tail) {
  if (!isWrappable(command, await ownFilters(process.cwd()).catch(() => [])))
    return console.error(`ctx-compile run: only plain test, build, lint and type-check commands are accepted, and those with "wrap: true" in your own filters; got: ${command}`), 2;
  let shrink = import("./shrink.js"), { code, raw } = await runPlain(command, process.cwd()), short = await (await shrink).shrinkOutput(command, raw, process.cwd(), tail).catch(() => null);
  return process.stdout.write(`${(short ?? raw).trimEnd()}
`), code;
}
export {
  hasBash,
  isWrappable,
  runCommand,
  runPlain
};
