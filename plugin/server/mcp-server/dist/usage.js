// packages/mcp-server/dist/usage.js
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPrices, requestCost } from "./prices.js";
import { storeDir, writeWhole } from "./store.js";
var HOUR_MS = 36e5, WINDOW_MS = 5 * HOUR_MS, KEPT_MS = 48 * HOUR_MS, CHUNK_BYTES = 4 * 1024 * 1024, NEW_LINE = 10, windowStart = (at, previous) => at < previous + WINDOW_MS ? previous : Math.floor(at / HOUR_MS) * HOUR_MS;
function openWindow(requests, now) {
  let start = requests.reduce((last, [at]) => windowStart(at, last), -1 / 0);
  return now < start + WINDOW_MS ? start : null;
}
function spentSince(requests, from) {
  let sum = { requests: 0, cost: 0, exact: !0 };
  for (let [at, cost] of requests)
    at < from || (sum.requests++, cost === null ? sum.exact = !1 : sum.cost += cost);
  return sum;
}
function startOfToday(now) {
  return new Date(now).setHours(0, 0, 0, 0);
}
function readEntry(line, prices) {
  try {
    let { timestamp, message } = JSON.parse(line), at = Date.parse(timestamp ?? "");
    return !message?.id || !message.usage || !message.model || message.model === "<synthetic>" || Number.isNaN(at) ? null : [message.id.slice(-16), [at, requestCost(message.model, message.usage, prices)]];
  } catch {
    return null;
  }
}
function readNew(file, from, size, stopAt, onLine) {
  let fd = fs.openSync(file, "r"), buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - from));
  try {
    let at = from;
    for (; at < size; ) {
      if (performance.now() > stopAt)
        return { at, stopped: !0 };
      let n = fs.readSync(fd, buffer, 0, buffer.length, at), last = n > 0 ? buffer.lastIndexOf(NEW_LINE, n - 1) : -1;
      if (last < 0) {
        if (n < CHUNK_BYTES)
          break;
        at += n;
        continue;
      }
      let lines = buffer.subarray(0, last + 1);
      for (let hit = lines.indexOf('"usage"'); hit >= 0; ) {
        let end = lines.indexOf(NEW_LINE, hit);
        onLine(lines.toString("utf-8", lines.lastIndexOf(NEW_LINE, hit) + 1, end)), hit = lines.indexOf('"usage"', end);
      }
      at += last + 1;
    }
    return { at, stopped: !1 };
  } finally {
    fs.closeSync(fd);
  }
}
function readKept(file, prices) {
  try {
    let kept = JSON.parse(fs.readFileSync(file, "utf-8"));
    if (kept.prices === prices && kept.read && kept.requests)
      return kept;
  } catch {
  }
  return { prices, read: {}, requests: {} };
}
async function recentUsage(options = {}) {
  let since = (options.now ?? Date.now()) - KEPT_MS, stopAt = performance.now() + (options.timeLimit ?? 1 / 0), prices = loadPrices(), keptFile = path.join(storeDir(), "cache", "usage.json"), kept = readKept(keptFile, JSON.stringify(prices)), root = path.join(options.home ?? os.homedir(), ".claude", "projects"), read = {}, complete = !0, changed = !1;
  for (let entry of fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: !0, recursive: !0 }) : []) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl"))
      continue;
    let file = path.join(entry.parentPath ?? entry.path ?? root, entry.name), name = path.relative(root, file);
    name in kept.read && (read[name] = kept.read[name]);
    try {
      let { size, mtimeMs } = fs.statSync(file), from = (read[name] ?? 0) <= size ? read[name] ?? 0 : 0;
      if (mtimeMs < since || from === size)
        continue;
      let { at, stopped } = readNew(file, from, size, stopAt, (line) => {
        let found = readEntry(line, prices);
        found && found[1][0] >= since && (kept.requests[found[0]] = found[1]);
      });
      read[name] = at, changed ||= at !== from, stopped && (complete = !1);
    } catch {
    }
  }
  let recent = Object.entries(kept.requests).filter(([, [at]]) => at >= since);
  return changed && await writeWhole(keptFile, JSON.stringify({ ...kept, read, requests: Object.fromEntries(recent) })).catch(() => {
  }), { requests: recent.map(([, r]) => r).sort((a, b) => a[0] - b[0]), complete };
}
export {
  WINDOW_MS,
  openWindow,
  recentUsage,
  spentSince,
  startOfToday,
  windowStart
};
