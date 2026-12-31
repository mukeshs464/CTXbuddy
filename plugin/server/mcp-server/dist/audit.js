// packages/mcp-server/dist/audit.js
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { lineKeys } from "../../compiler/dist/repeats.js";
import { ChatMemory } from "./chatMemory.js";
import { ownFilters } from "./filters.js";
import { loadPrices, requestCost } from "./prices.js";
import { claudeLogDir } from "./report.js";
import { advise, Startup, usedPart } from "./startup.js";
import { callKey, callLabel, tidyFile, tidyText } from "./tidyResult.js";
var DAY_MS = 864e5, CACHE_MS = 55 * 6e4, REBUILD_TOKENS = 2e4, zero = () => ({ startup: 0, startupMore: 0, rules: 0, repeats: 0 }), KEYS = ["startup", "startupMore", "rules", "repeats"], sum = (r) => r.startup + r.startupMore + r.rules + r.repeats;
async function chatFiles(dir, since) {
  let found = [];
  for (let e of await fsp.readdir(dir, { withFileTypes: !0, recursive: !0 }).catch(() => [])) {
    if (!e.isFile() || !e.name.endsWith(".jsonl"))
      continue;
    let file = path.join(e.parentPath ?? e.path ?? dir, e.name);
    (await fsp.stat(file)).mtimeMs >= since && found.push(file);
  }
  return found;
}
async function* entries(file) {
  let seen = /* @__PURE__ */ new Set();
  for await (let line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: 1 / 0 })) {
    let e;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.uuid) {
      if (seen.has(e.uuid))
        continue;
      seen.add(e.uuid);
    }
    yield e;
  }
}
var blocksOf = (e) => Array.isArray(e.message?.content) ? e.message.content : [], textOf = (b) => typeof b.content == "string" ? b.content : (b.content ?? []).map((c) => c.text ?? "").join(`
`);
async function firstTools(file) {
  for await (let line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: 1 / 0 }))
    if (line.includes('"prompt_snapshot"'))
      try {
        let a = JSON.parse(line).attachment;
        if (a?.type === "prompt_snapshot" && a.tools?.length)
          return a;
      } catch {
      }
  return null;
}
async function countUses(files) {
  let uses = /* @__PURE__ */ new Map();
  for (let file of files)
    for await (let line of readline.createInterface({ input: fs.createReadStream(file), crlfDelay: 1 / 0 }))
      if (!(!line.includes('"tool_use"') || !line.includes('"assistant"')))
        try {
          for (let b of blocksOf(JSON.parse(line))) {
            if (b.type !== "tool_use" || !b.name)
              continue;
            let part = usedPart(b.name, b.input ?? {});
            uses.set(part, (uses.get(part) ?? 0) + 1);
          }
        } catch {
        }
  return uses;
}
function rates(model, usage, prices) {
  let kind = (usage.cache_creation?.ephemeral_1h_input_tokens ?? 0) > 0 ? { cache_creation: { ephemeral_1h_input_tokens: 1e6 } } : {}, n2 = (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) > 1e5 ? 1e6 : 1e3, fresh = requestCost(model, { cache_creation_input_tokens: n2, ...kind.cache_creation ? { cache_creation: { ephemeral_1h_input_tokens: n2 } } : {} }, prices), again = requestCost(model, { cache_read_input_tokens: n2 }, prices);
  return fresh === null || again === null ? null : { fresh: fresh / n2, again: again / n2 };
}
async function auditChat(file, tools) {
  let { count, prices, filters, uses } = tools, startup = new Startup(count), memory = new ChatMemory(), calls = /* @__PURE__ */ new Map(), chat = {
    file,
    requests: 0,
    sent: 0,
    output: 0,
    cost: 0,
    first: 0,
    removed: zero(),
    savedCost: 0,
    made: { startup: 0, loaded: 0, results: 0, other: 0 },
    started: 0,
    rebuilds: { idle: 0, switched: 0, tokens: 0, cost: 0 }
  }, tools1 = await firstTools(file);
  tools1 && startup.read(tools1);
  let start = { all: 0, off: 0, more: 0 }, startChanged = !0, results = 0, loaded = 0, other = 0, old = zero(), fresh = zero(), newText = 0, scale = 0, last = { id: "", at: 0, model: "" }, compacted = !1;
  for await (let e of entries(file)) {
    if (e.type === "system" && e.subtype === "compact_boundary") {
      startup.restart(), memory.clear(), results = loaded = other = newText = 0, old = zero(), fresh = zero(), startChanged = compacted = !0;
      continue;
    }
    if (e.attachment) {
      if (startup.read(e.attachment))
        startChanged = !0;
      else if (e.attachment.type !== "hook_success") {
        let n2 = count(JSON.stringify(e.attachment.content ?? e.attachment));
        /^(?:invoked_skills|deferred_tools_record)$/.test(e.attachment.type ?? "") ? loaded += n2 : other += n2, newText += n2;
      }
      continue;
    }
    let m = e.message;
    if (!(!m || e.type !== "user" && e.type !== "assistant")) {
      if (m.usage && m.id && m.model && m.model !== "<synthetic>") {
        let at = Date.parse(e.timestamp ?? "") || last.at;
        if (m.id !== last.id) {
          let u = m.usage, written = u.cache_creation_input_tokens ?? 0, sent = (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + written;
          if (startChanged) {
            let parts = advise(startup.list(), uses), size = (which) => parts.filter(which).reduce((n2, p) => n2 + p.tokens, 0);
            start = { all: size(() => !0), off: size((p) => p.advice === "off"), more: size((p) => p.advice === "off-too") }, startChanged = !1;
          }
          let counted = start.all + loaded + results + other;
          chat.requests === 0 && (chat.first = sent, chat.started = at, scale = counted > 5e3 ? Math.min(1.5, Math.max(1, sent / counted)) : 1.2);
          let fit = Math.min(scale, sent / Math.max(1, counted)), isNew = chat.requests === 0, removed = { startup: start.off, startupMore: start.more, rules: old.rules + fresh.rules, repeats: old.repeats + fresh.repeats };
          for (let k of KEYS)
            chat.removed[k] += removed[k] * fit;
          chat.requests++, chat.sent += sent, chat.made.startup += start.all * fit, chat.made.results += results * fit, chat.made.loaded += loaded * fit, chat.made.other += sent - (start.all + loaded + results) * fit;
          let cost = requestCost(m.model, u, prices);
          chat.cost = cost === null || chat.cost === null ? null : chat.cost + cost;
          let price = rates(m.model, u, prices), rebuilt = !isNew && !compacted && written > REBUILD_TOKENS + newText * fit * 1.5;
          if (rebuilt && price) {
            let why = last.model !== m.model ? "switched" : at - last.at > CACHE_MS ? "idle" : null;
            why && (chat.rebuilds[why]++, chat.rebuilds.tokens += written, chat.rebuilds.cost += written * (price.fresh - price.again));
          }
          if (!price)
            chat.savedCost = null;
          else if (chat.savedCost !== null) {
            let now = sum(fresh) * fit, before = (sum(removed) - sum(fresh)) * fit, kept = rebuilt || isNew ? price.again + (price.fresh - price.again) * (written + (u.input_tokens ?? 0)) / sent : price.again;
            chat.savedCost += now * price.fresh + before * kept;
          }
          for (let k of KEYS)
            old[k] += fresh[k];
          fresh = zero(), newText = 0, compacted = !1, chat.output += u.output_tokens ?? 0;
        }
        last = { id: m.id, at, model: m.model };
      }
      if (typeof m.content == "string") {
        let n2 = count(m.content);
        other += n2, newText += n2;
        continue;
      }
      for (let b of blocksOf(e))
        if (b.type === "tool_use" && b.id) {
          calls.set(b.id, b);
          let n2 = count(JSON.stringify(b.input ?? {}));
          other += n2, newText += n2;
        } else if (b.type === "text") {
          let n2 = count(b.text ?? "");
          other += n2, newText += n2;
        } else if (b.type === "tool_result" && b.tool_use_id) {
          let call = calls.get(b.tool_use_id), raw = textOf(b), before = count(raw);
          if (results += before, newText += before, !call?.name || !raw || raw.startsWith("<persisted-output>"))
            continue;
          let input = call.input ?? {}, { ruled, text } = replay(call.name, input, raw, memory, filters), afterRules = ruled === raw ? before : count(ruled), after = text === ruled ? afterRules : count(text);
          fresh.rules += before - afterRules, fresh.repeats += afterRules - after;
          let shown = (typeof input.command == "string" && input.command.length > 600 ? `${input.command}
` : "") + text;
          memory.add(shown.length, lineKeys(shown), callLabel(call.name, input));
        }
    }
  }
  return chat.requests > 0 ? { chat, startup, scale } : null;
}
function replay(tool, input, raw, memory, filters) {
  if (tool === "Read") {
    let numbered = /^\s*(\d+)\t/, lines = raw.split(`
`), from = Number(numbered.exec(lines[0])?.[1] ?? 0);
    if (!from)
      return { ruled: raw, text: raw };
    let file = String(input.file_path ?? ""), part = tidyFile(file, lines.map((l) => l.replace(numbered, "")).join(`
`), from, memory);
    if (!part)
      return { ruled: raw, text: raw };
    memory.markShortened(callKey("Read", { file_path: file }));
    let content = part.content.split(`
`).map((l, i) => `${part.startLine + i}	${l}`).join(`
`);
    return { ruled: raw, text: `${content}
${part.note}` };
  }
  if (!/^(?:Bash|PowerShell|Grep|Glob|mcp__.*)$/.test(tool))
    return { ruled: raw, text: raw };
  let r = tidyText(tool, input, raw, memory, filters), text = r.complete ? r.text : `${r.text}
[ctx-compile: shortened; full output in ~/.ctx-compile/output/abcdefgh-abc.txt]`;
  return r.kind === null || text.length >= raw.length ? { ruled: raw, text: raw } : (r.folded && memory.markShortened(callKey(tool, input)), { ruled: r.ruled.length < raw.length ? r.ruled : raw, text });
}
async function audit(repo, days, options = {}) {
  let root = path.resolve(repo), home = options.home ?? os.homedir(), files = await chatFiles(claudeLogDir(root, home), (options.now ?? Date.now()) - days * DAY_MS), { countTokens } = await import("../../compiler/dist/tokenizer.js"), sizes = /* @__PURE__ */ new Map(), tools = { count: (text) => {
    if (text.length > 400)
      return countTokens(text);
    let n2 = sizes.get(text);
    return n2 === void 0 && sizes.set(text, n2 = countTokens(text)), n2;
  }, prices: loadPrices(), filters: await ownFilters(root).catch(() => []), uses: await countUses(files) }, chats = [], newest = { at: -1, parts: [], first: 0, started: 0, scale: 1.2 };
  for (let file of files) {
    let done = await auditChat(file, tools);
    if (!done)
      continue;
    chats.push(done.chat);
    let at = /[\\/]subagents[\\/]/.test(file) ? 0 : (await fsp.stat(file)).mtimeMs, parts = done.startup.list();
    at > newest.at && parts.length > 0 && (newest = { at, parts: advise(parts, tools.uses), first: done.chat.first, started: done.chat.started, scale: done.scale });
  }
  return { root, days, chats, parts: newest.parts, newestFirst: newest.first, newestStarted: newest.started, scale: newest.scale };
}
var n = (v) => Math.round(v).toLocaleString("en-US"), usd = (v) => v === null ? "price not known" : `$${v.toFixed(2)}`, pct = (part, all) => `${all > 0 ? (100 * part / all).toFixed(1) : "0.0"}%`;
function totals(chats) {
  let t = {
    chats: chats.length,
    requests: 0,
    sent: 0,
    cost: 0,
    removed: zero(),
    savedCost: 0,
    made: { startup: 0, loaded: 0, results: 0, other: 0 },
    rebuilds: { idle: 0, switched: 0, tokens: 0, cost: 0 }
  };
  for (let c of chats) {
    t.requests += c.requests, t.sent += c.sent, t.cost = t.cost === null || c.cost === null ? null : t.cost + c.cost, t.savedCost = t.savedCost === null || c.savedCost === null ? null : t.savedCost + c.savedCost;
    for (let k of KEYS)
      t.removed[k] += c.removed[k];
    for (let k of ["startup", "loaded", "results", "other"])
      t.made[k] += c.made[k];
    for (let k of ["idle", "switched", "tokens", "cost"])
      t.rebuilds[k] += c.rebuilds[k];
  }
  return t;
}
function formatAudit(d) {
  let t = totals(d.chats);
  if (t.requests === 0)
    return `No Claude Code chats of ${d.root} in the last ${d.days} days.`;
  let line = (name, v) => `  ${name.padEnd(46)} ${n(v).padStart(14)}  ${pct(v, t.sent).padStart(6)}`, all = sum(t.removed);
  return [
    `Token audit of ${d.root}`,
    `Last ${d.days} days: ${t.chats} chats and helper agents, ${n(t.requests)} requests to the model.`,
    "",
    `Sent to the model: ${n(t.sent)} tokens, ${n(t.sent / t.requests)} for each request (exact, from Claude Code's own log).`,
    `At API list prices: ${usd(t.cost)}.`,
    "",
    "What was sent:",
    line("Start-up text, sent again with every request", t.made.startup),
    line("Skills and tools loaded on the way", t.made.loaded),
    line("Results of commands, files and searches", t.made.results),
    line("Everything else (talk, code written, thinking)", t.made.other),
    "",
    "What CTXbuddy would have taken out, had Claude made the same steps:",
    line("Connectors and plugins never used here", t.removed.startup),
    line("Claude's own tools never used here (--more)", t.removed.startupMore),
    line("Noise in command output", t.removed.rules),
    line("Text the chat already showed", t.removed.repeats),
    line("Together", all),
    `  ${"At API list prices".padEnd(46)} ${usd(t.savedCost).padStart(14)}  ${t.cost && t.savedCost !== null ? pct(t.savedCost, t.cost).padStart(6) : ""}`,
    ...t.rebuilds.idle + t.rebuilds.switched > 0 ? [
      "",
      `Paid twice: ${n(t.rebuilds.tokens)} tokens were sent as new again, ${t.rebuilds.idle} time(s) after a break of an hour and ${t.rebuilds.switched} time(s) after a change of model (${usd(t.rebuilds.cost)}). Use /compact before a long break.`
    ] : [],
    "",
    ...t.made.loaded > t.sent * 0.05 ? ["A skill, once used, is sent with every request until the chat ends. Start a new chat for a new job.", ""] : [],
    "The sizes of the requests are exact. How they split up is counted with another tokenizer and scaled to the exact size of each chat's first request."
  ].join(`
`);
}
function formatParts(d) {
  if (d.parts.length === 0)
    return `No Claude Code chat of ${d.root} to look at yet. Send one message in this folder, then run this again.`;
  let real = (v) => v * d.scale, total = d.parts.reduce((s, p) => s + p.tokens, 0), group = (advice) => d.parts.filter((p) => p.advice === advice), rows = (parts) => parts.map((p) => `  ${n(real(p.tokens)).padStart(8)}  ${p.name.slice(0, 34).padEnd(34)}  ${p.kind.padEnd(9)}  ${p.why}`), size = (parts) => real(parts.reduce((s, p) => s + p.tokens, 0)), keep = group("keep");
  return [
    `Start-up text of ${d.root}: about ${n(real(total))} tokens, sent with every request.`,
    `The first request of the newest chat was ${n(d.newestFirst)} tokens (exact, from Claude Code's log).`,
    "",
    `Never used here, or there twice: ${n(size(group("off")))} tokens in every request`,
    ...rows(group("off")),
    "",
    `Claude's own extras, never used here (switched off only with --more): ${n(size(group("off-too")))} tokens`,
    ...rows(group("off-too")),
    "",
    `Kept: ${n(size(keep))} tokens`,
    ...rows(keep.slice(0, 12)),
    ...keep.length > 12 ? [`  and ${keep.length - 12} more`] : []
  ].join(`
`);
}
export {
  audit,
  chatFiles,
  formatAudit,
  formatParts,
  totals
};
