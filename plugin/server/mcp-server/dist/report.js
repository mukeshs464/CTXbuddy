// packages/mcp-server/dist/report.js
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compressOutput } from "../../compiler/dist/outputCompress.js";
import { ownFilters } from "./filters.js";
import { loadPrices, PRICES_AS_OF, pricesFile, requestCost } from "./prices.js";
import { readJsonLines, readSavings } from "./store.js";
import { openWindow, recentUsage, spentSince, startOfToday, WINDOW_MS, windowStart } from "./usage.js";
import { wrapScript } from "./wrapScript.js";
var DAY_MS = 864e5, LARGE_TOKENS = 1500, MAX_ROWS = 6;
function startOf(timestamp, by) {
  if (by === "month")
    return timestamp.slice(0, 7);
  let day = /* @__PURE__ */ new Date(`${timestamp.slice(0, 10)}T00:00:00Z`);
  return by === "week" && day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7), day.toISOString().slice(0, 10);
}
var zero = () => ({ requests: 0, newInput: 0, cachedInput: 0, output: 0, cost: 0 });
function addTo(t, u, cost) {
  t.requests++, t.newInput += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), t.cachedInput += u.cache_read_input_tokens ?? 0, t.output += u.output_tokens ?? 0, t.cost = t.cost === null || cost === null ? null : t.cost + cost;
}
function claudeLogDir(repo, home = os.homedir()) {
  let name = path.resolve(repo).replace(/[^a-zA-Z0-9]/g, "-");
  return path.join(home, ".claude", "projects", name);
}
async function logFiles(dir, since) {
  let entries = await fs.readdir(dir, { withFileTypes: !0, recursive: !0 }).catch(() => []), files = [];
  for (let e of entries) {
    if (!e.isFile() || !e.name.endsWith(".jsonl"))
      continue;
    let file = path.join(e.parentPath ?? e.path ?? dir, e.name);
    (await fs.stat(file)).mtimeMs >= since && files.push(file);
  }
  return files;
}
var blocks = (e) => Array.isArray(e.message?.content) ? e.message.content : [], resultText = (b) => typeof b.content == "string" ? b.content : (b.content ?? []).map((c) => c.text ?? "").join(`
`);
function userText(e) {
  if (e.message?.role !== "user")
    return "";
  let c = e.message.content;
  return (typeof c == "string" ? c : blocks(e).map((b) => b.type === "text" ? b.text ?? "" : "").join(" ")).replace(/<([\w-]+)[^>]*>[\s\S]*?<\/\1>/g, " ").replace(/\s+/g, " ").trim();
}
function label(tool, input) {
  if (typeof input.command != "string")
    return tool.replace(/^mcp__(.+)__/, "$1: ");
  let parts = input.command.split(/&&|;|\n/).map((p) => p.split("|")[0].trim()).filter((p) => p && !/^(?:cd|export|echo)\b|^#|^\w+=/.test(p)), words = (parts[0] ?? input.command).trim().split(/\s+/), pair = /^(?:git|npm|npx|pnpm|yarn|docker|kubectl|gh|python3?|node|cargo|go|make)$/.test(words[0]) && /^[\w-]+$/.test(words[1] ?? "");
  return words.slice(0, pair ? 2 : 1).join(" ").slice(0, 40) + (parts.length > 1 ? " + more" : "");
}
function shorter(command, text, filters) {
  let own = compressOutput(command, text, filters);
  if (own.changed && own.kind)
    return { kind: own.kind, text: own.text };
  if (own.kind || !wrapScript(command, "x", filters))
    return null;
  let inside = compressOutput("npm test", text);
  return inside.changed ? { kind: "test", text: inside.text } : null;
}
async function readReport(repo, days, options = {}) {
  let root = path.resolve(repo), since = (options.now ?? Date.now()) - days * DAY_MS, prices = loadPrices(), filters = await ownFilters(root).catch(() => []), { countTokens } = await import("../../compiler/dist/tokenizer.js"), requests = /* @__PURE__ */ new Map(), sessions = /* @__PURE__ */ new Map(), missed = /* @__PURE__ */ new Map(), large = /* @__PURE__ */ new Map(), seenResults = /* @__PURE__ */ new Set(), logDir = options.logDir ?? claudeLogDir(root);
  for (let file of await logFiles(logDir, since)) {
    let helperFile = /[\\/]subagents[\\/]/.test(file), parent = path.relative(logDir, file).split(/[\\/]/)[0].replace(/\.jsonl$/, ""), calls = /* @__PURE__ */ new Map();
    for (let e of await readJsonLines(file)) {
      if (!(Date.parse(e.timestamp ?? "") >= since))
        continue;
      let helper = helperFile || e.isSidechain === !0, id = helperFile ? parent : e.sessionId ?? parent, s = sessions.get(id);
      s || sessions.set(id, s = { id, startedAt: e.timestamp, title: "", main: zero(), helpers: zero() }), e.timestamp < s.startedAt && (s.startedAt = e.timestamp), !s.title && !helper && (s.title = userText(e).slice(0, 80));
      let { id: messageId, model, usage } = e.message ?? {};
      usage && messageId && model && model !== "<synthetic>" && requests.set(`${messageId}:${e.requestId ?? ""}`, { at: e.timestamp, session: id, helper, model, usage });
      for (let b of blocks(e)) {
        if (b.type === "tool_use" && b.id && b.name && calls.set(b.id, { tool: b.name, input: b.input ?? {} }), b.type !== "tool_result" || !b.tool_use_id || seenResults.has(b.tool_use_id))
          continue;
        seenResults.add(b.tool_use_id);
        let call = calls.get(b.tool_use_id), text = resultText(b);
        if (!call || text.length < 1200 || text.includes("[ctx-compile: shortened;"))
          continue;
        let command = call.input.command, less = typeof command == "string" ? shorter(command, text, filters) : null;
        if (!less && text.length < LARGE_TOKENS * 2)
          continue;
        let tokens = countTokens(text);
        if (less) {
          let row = missed.get(less.kind) ?? { kind: less.kind, runs: 0, before: 0, after: 0 };
          row.runs++, row.before += tokens, row.after += countTokens(less.text), missed.set(less.kind, row);
        } else if (tokens >= LARGE_TOKENS) {
          let what = label(call.tool, call.input), row = large.get(what) ?? { what, count: 0, tokens: 0 };
          row.count++, row.tokens += tokens, large.set(what, row);
        }
      }
    }
  }
  let rows = /* @__PURE__ */ new Map(), total = zero(), helpers = zero();
  for (let r of requests.values()) {
    let cost = requestCost(r.model, r.usage, prices), day = startOf(r.at, options.by ?? "day"), key = `${day} ${r.model}`, row = rows.get(key) ?? { day, model: r.model, ...zero() };
    rows.set(key, row);
    let s = sessions.get(r.session);
    for (let t of [row, total, ...r.helper ? [helpers] : [], ...s ? [r.helper ? s.helpers : s.main] : []])
      addTo(t, r.usage, cost);
  }
  let savings = /* @__PURE__ */ new Map();
  for (let s of await readSavings()) {
    if (!(Date.parse(s.at) >= since) || !isInside(root, s.cwd))
      continue;
    let row = savings.get(s.kind) ?? { kind: s.kind, runs: 0, before: 0, after: 0 };
    row.runs++, row.before += s.before, row.after += s.after, savings.set(s.kind, row);
  }
  let bySaved = (a, b) => b.before - b.after - (a.before - a.after);
  return {
    repoPath: root,
    days,
    savings: Array.from(savings.values()).sort(bySaved),
    usage: Array.from(rows.values()).sort((a, b) => a.day.localeCompare(b.day) || a.model.localeCompare(b.model)),
    sessions: Array.from(sessions.values()).filter((s) => s.main.requests + s.helpers.requests > 0).sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    total,
    helpers,
    missed: Array.from(missed.values()).sort(bySaved),
    large: Array.from(large.values()).sort((a, b) => b.tokens - a.tokens).slice(0, MAX_ROWS),
    pricesAsOf: PRICES_AS_OF,
    pricesFile: pricesFile()
  };
}
function isInside(root, dir) {
  let rel = path.relative(root, dir);
  return !rel.startsWith("..") && !path.isAbsolute(rel);
}
var n = (v) => Math.round(v).toLocaleString("en-US"), usd = (v) => v === null ? "price not known" : `$${v.toFixed(2)}`, savingLine = (r) => `  ${r.kind}: ${r.runs} run(s), ${n(r.before)} -> ${n(r.after)} tokens (-${Math.round((1 - r.after / r.before) * 100)}%)`;
async function readRequests(since, options = {}) {
  let requests = /* @__PURE__ */ new Map();
  for (let file of await logFiles(path.join(options.home ?? os.homedir(), ".claude", "projects"), since))
    for (let line of (await fs.readFile(file, "utf-8")).split(`
`)) {
      if (!line.includes('"usage"'))
        continue;
      let e;
      try {
        e = JSON.parse(line);
      } catch {
        continue;
      }
      let at = Date.parse(e.timestamp ?? ""), { id, model, usage } = e.message ?? {};
      at >= since && id && model && model !== "<synthetic>" && usage && requests.set(`${id}:${e.requestId ?? ""}`, { at, model, usage, file });
    }
  return Array.from(requests.values()).sort((a, b) => a.at - b.at);
}
async function readWindows(days, options = {}) {
  let prices = loadPrices(), windows = [], last = -1 / 0;
  for (let r of await readRequests((options.now ?? Date.now()) - days * DAY_MS, options)) {
    let start = windowStart(r.at, last);
    start !== last && (windows.push({ startedAt: new Date(start).toISOString(), endsAt: new Date(start + WINDOW_MS).toISOString(), ...zero() }), last = start), addTo(windows[windows.length - 1], r.usage, requestCost(r.model, r.usage, prices));
  }
  return windows;
}
async function readRecent(options = {}) {
  let now = options.now ?? Date.now(), { requests, complete } = await recentUsage({ ...options, now, timeLimit: 5e3 }), start = openWindow(requests, now);
  return {
    today: spentSince(requests, startOfToday(now)),
    lastHour: spentSince(requests, now - 36e5),
    window: start === null ? null : { ...spentSince(requests, start), startedAt: new Date(start).toISOString(), endsAt: new Date(start + WINDOW_MS).toISOString() },
    complete
  };
}
function formatWindows(windows, now = Date.now()) {
  let local = (iso) => new Date(iso).toLocaleString("sv-SE").slice(0, 16), out = ["Claude Code use in 5-hour windows, all projects (from its own logs):"];
  for (let w of windows) {
    let left = Math.round((Date.parse(w.endsAt) - now) / 6e4);
    out.push(`  ${local(w.startedAt)} - ${local(w.endsAt).slice(11)}: ${n(w.requests)} requests, new input ${n(w.newInput)}, cached input ${n(w.cachedInput)}, output ${n(w.output)}, ${usd(w.cost)}` + (left > 0 ? ` (now; ${Math.floor(left / 60)}h ${left % 60}m left)` : ""));
  }
  return windows.length === 0 && out.push("  no sessions found"), out.push("", `API list prices of ${PRICES_AS_OF}. The logs do not say what a plan's limit is, or what was used outside Claude Code.`), out.join(`
`);
}
async function formatReport(repo, days, home, by) {
  let d = await readReport(repo, days, { by, ...home ? { logDir: claudeLogDir(repo, home) } : {} }), out = [`Last ${days} day(s), ${d.repoPath}`, "", "Command output shortened by CTXbuddy:"];
  out.push(...d.savings.length ? d.savings.map(savingLine) : ["  nothing yet"]), d.missed.length && (out.push("", "Could have been shortened but was not (check with `doctor`; runs from before setup count too):"), out.push(...d.missed.map(savingLine))), d.large.length && (out.push("", "Largest results read in full:"), out.push(...d.large.map((l) => `  ${l.what}: ${l.count} time(s), ${n(l.tokens)} tokens`))), out.push("", "Tokens used by Claude Code in this project (from its own logs):"), d.usage.length === 0 && out.push("  no sessions found");
  for (let r of d.usage)
    out.push(`  ${r.day} ${r.model}: ${n(r.requests)} requests, new input ${n(r.newInput)}, cached input ${n(r.cachedInput)}, output ${n(r.output)}, ${usd(r.cost)}`);
  if (d.sessions.length) {
    out.push("", "By chat (main chat + helper agents):");
    for (let s of d.sessions.slice(0, 10))
      out.push(`  ${s.startedAt.slice(0, 16).replace("T", " ")} ${usd(s.main.cost)} + ${usd(s.helpers.cost)}  ${s.title || s.id.slice(0, 8)}`);
    out.push("", `Total ${usd(d.total.cost)}, of which helper agents ${usd(d.helpers.cost)}. API list prices of ${d.pricesAsOf}; a Claude plan is billed differently. Own prices: ${d.pricesFile}`);
  }
  return out.join(`
`);
}
export {
  claudeLogDir,
  formatReport,
  formatWindows,
  readRecent,
  readReport,
  readRequests,
  readWindows
};
