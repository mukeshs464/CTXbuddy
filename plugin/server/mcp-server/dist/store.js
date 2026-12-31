// packages/mcp-server/dist/store.js
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
var KEPT_OUTPUTS = 40;
function storeDir() {
  return process.env.CTX_COMPILE_HOME ?? path.join(os.homedir(), ".ctx-compile");
}
function savingsFile() {
  return path.join(storeDir(), "savings.jsonl");
}
async function writeWhole(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: !0, mode: 448 });
  let part = `${file}.${process.pid}.tmp`;
  try {
    await fs.writeFile(part, text, { encoding: "utf-8", mode: 384 }), await fs.rename(part, file);
  } catch (err) {
    throw await fs.rm(part, { force: !0 }), err;
  }
}
async function keep(text, extension) {
  let dir = path.join(storeDir(), "output");
  await fs.mkdir(dir, { recursive: !0, mode: 448 });
  let file = path.join(dir, `${Date.now().toString(36)}-${process.pid.toString(36)}${extension}`);
  await fs.writeFile(file, text, { encoding: "utf-8", mode: 384 });
  let old = (await fs.readdir(dir)).filter((f) => /\.(?:log|txt|json)$/.test(f)).sort();
  for (let name of old.slice(0, Math.max(0, old.length - KEPT_OUTPUTS)))
    await fs.rm(path.join(dir, name), { force: !0 });
  return file;
}
async function saveRawOutput(raw) {
  let file = await keep(raw, ".txt"), inHome = path.relative(os.homedir(), file);
  return (inHome.startsWith("..") || path.isAbsolute(inHome) ? file : `~/${inHome}`).replace(/\\/g, "/");
}
async function recordSavingLater(saving) {
  let job = await keep(JSON.stringify(saving), ".json");
  spawn(process.execPath, [fileURLToPath(new URL("./countSaving.js", import.meta.url)), job], {
    cwd: os.homedir(),
    // a process locks its folder on Windows, so not a project's and not the store
    detached: !0,
    stdio: "ignore",
    windowsHide: !0
  }).unref();
}
async function recordSaving(entry) {
  await fs.mkdir(storeDir(), { recursive: !0 }), await fs.appendFile(savingsFile(), `${JSON.stringify(entry)}
`, "utf-8");
}
async function readEnd(file, bytes) {
  let handle = await fs.open(file);
  try {
    let { size } = await handle.stat(), from = Math.max(0, size - bytes), { buffer, bytesRead } = await handle.read(Buffer.alloc(size - from), 0, size - from, from);
    return buffer.toString("utf-8", 0, bytesRead);
  } finally {
    await handle.close();
  }
}
async function readJsonLines(file, lastBytes = 1 / 0) {
  return (await (lastBytes === 1 / 0 ? fs.readFile(file, "utf-8") : readEnd(file, lastBytes)).catch(() => "")).split(`
`).flatMap((line) => {
    if (!line.trim())
      return [];
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}
function readSavings(lastBytes) {
  return readJsonLines(savingsFile(), lastBytes);
}
export {
  readJsonLines,
  readSavings,
  recordSaving,
  recordSavingLater,
  saveRawOutput,
  storeDir,
  writeWhole
};
