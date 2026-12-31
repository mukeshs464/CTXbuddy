// packages/mcp-server/dist/safebuddy/code/programs.js
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
var TIMEOUT_MS = 18e4;
function findProgram(name) {
  let wanted = process.platform === "win32" ? new RegExp(`^${name}(?:_windows_amd64)?\\.exe$`, "i") : new RegExp(`^${name}(?:_(?:linux|darwin)_\\w+)?$`);
  for (let dir of [process.env.SAFEBUDDY_TOOLS, ...(process.env.PATH ?? "").split(path.delimiter)])
    if (!(!dir || !path.isAbsolute(dir)))
      try {
        let file = fs.readdirSync(dir).find((f) => wanted.test(f));
        if (file)
          return path.join(dir, file);
      } catch {
      }
  return null;
}
function runProgram(file, args, cwd) {
  return new Promise((resolve) => {
    let child = spawn(file, args, { cwd, stdio: ["ignore", "pipe", "ignore"], windowsHide: !0, timeout: TIMEOUT_MS }), chunks = [];
    child.stdout.on("data", (c) => chunks.push(c)), child.on("error", () => resolve(null)), child.on("close", (code) => resolve(code === null ? null : { code, out: Buffer.concat(chunks).toString("utf-8") }));
  });
}
export {
  findProgram,
  runProgram
};
