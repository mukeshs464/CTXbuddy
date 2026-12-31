// packages/mcp-server/dist/chatMemory.js
import fs from "node:fs/promises";
import path from "node:path";
import { lineKeys } from "../../compiler/dist/repeats.js";
import { storeDir } from "./store.js";
var REMEMBERED_CHARS = 3e5, KEPT_MS = 3 * 864e5, ChatMemory = class {
  outputs = [];
  counts = /* @__PURE__ */ new Map();
  labels = /* @__PURE__ */ new Map();
  chars = 0;
  /** Calls whose answer was shortened: when Claude asks again, it needs all of it. */
  shortened = /* @__PURE__ */ new Set();
  has(key) {
    return this.counts.has(key);
  }
  /** The latest call that showed this line. */
  where(key) {
    return this.labels.get(key) || void 0;
  }
  add(chars, keys, label = "") {
    this.outputs.push({ chars, keys }), this.chars += chars;
    for (let k of keys)
      this.counts.set(k, (this.counts.get(k) ?? 0) + 1), this.labels.set(k, label);
    for (; this.chars > REMEMBERED_CHARS && this.outputs.length > 1; ) {
      let old = this.outputs.shift();
      this.chars -= old.chars;
      for (let k of old.keys) {
        let n = this.counts.get(k) - 1;
        n > 0 ? this.counts.set(k, n) : (this.counts.delete(k), this.labels.delete(k));
      }
    }
  }
  markShortened(call) {
    this.shortened.add(call);
  }
  /** True once for each shortened call. */
  askedAgain(call) {
    return this.shortened.delete(call);
  }
  clear() {
    this.outputs = [], this.counts.clear(), this.labels.clear(), this.chars = 0, this.shortened.clear();
  }
}, memoryDir = () => path.join(storeDir(), "shown"), safe = (id) => id.replace(/[^\w-]/g, "").slice(0, 80);
function memoryFile(session, agent) {
  return path.join(memoryDir(), `${safe(session)}${agent ? `.${safe(agent)}` : ""}.txt`);
}
async function loadMemory(session, agent) {
  let memory = new ChatMemory(), text = await fs.readFile(memoryFile(session, agent), "utf-8").catch(() => "");
  for (let line of text.split(`
`))
    if (line.startsWith("!"))
      memory.markShortened(line.slice(1));
    else if (line.startsWith("?"))
      memory.askedAgain(line.slice(1));
    else if (line) {
      let [chars, label, ...keys] = line.split(" ");
      memory.add(Number(chars) || 0, keys, decodeURIComponent(label));
    }
  return memory;
}
async function saveShown(session, agent, entry) {
  await fs.mkdir(memoryDir(), { recursive: !0, mode: 448 });
  let lines = [
    ...entry.asked ? [`?${entry.asked}`] : [],
    ...entry.shortened ? [`!${entry.shortened}`] : [],
    [entry.shown.length, encodeURIComponent(entry.label), ...lineKeys(entry.shown)].join(" ")
  ];
  await fs.appendFile(memoryFile(session, agent), `${lines.join(`
`)}
`, { encoding: "utf-8", mode: 384 });
}
async function forgetChat(session) {
  await fs.rm(memoryFile(session), { force: !0 });
  let before = Date.now() - KEPT_MS;
  for (let name of await fs.readdir(memoryDir()).catch(() => [])) {
    let file = path.join(memoryDir(), name);
    ((await fs.stat(file).catch(() => null))?.mtimeMs ?? 1 / 0) < before && await fs.rm(file, { force: !0 });
  }
}
export {
  ChatMemory,
  REMEMBERED_CHARS,
  forgetChat,
  loadMemory,
  saveShown
};
