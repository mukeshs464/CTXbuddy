// packages/mcp-server/dist/startup.js
import { PLUGIN } from "./rules.js";
import fs from "node:fs/promises";
import path from "node:path";
import { storeDir, writeWhole } from "./store.js";
var APP_EXTRAS = {
  Claude_Browser: "Built-in browser",
  "claude-artifacts": "Artifacts",
  "claude-in-chrome": "Claude in Chrome",
  "computer-use": "Computer use",
  visualize: "Inline visuals",
  "scheduled-tasks": "Scheduled tasks",
  "mcp-registry": "Connector search"
}, APP_CORE = /^(?:ccd_|terminal$|claude-code-remote$|remote-devices$)/, OPTIONAL_TOOLS = /* @__PURE__ */ new Set([
  "Workflow",
  "NotebookEdit",
  "ReportFindings",
  "ScheduleWakeup",
  "SearchPlugins",
  "SuggestPluginInstall",
  "SuggestSkills",
  "SendUserFile",
  "ListAgents",
  "CronCreate",
  "CronDelete",
  "CronList",
  "PushNotification",
  "RemoteTrigger",
  "SavePlugin",
  "SearchSkills",
  "ListSkills",
  "ListPlugins",
  "SendToProject",
  "SendToProjectContext",
  "EnterWorktree",
  "ExitWorktree"
]), plain = (s) => s.replace(/[^\w-]+/g, "_"), OURS = "ctx-compile";
function ownerOfTool(tool) {
  return tool.startsWith("mcp__") ? ownerOfServer(tool.slice(5).split("__")[0]) : { id: `tool:${tool}`, kind: "tool", name: tool };
}
function ownerOfServer(server) {
  let plugin = /^plugin[_:](.+)[_:]([^_:]+)$/.exec(server);
  if (plugin)
    return { id: `plugin:${plain(plugin[1])}`, kind: "plugin", name: plugin[1].replace(/_/g, "-") };
  if (APP_CORE.test(server))
    return { id: "app", kind: "app", name: "Claude app" };
  if (APP_EXTRAS[server])
    return { id: `server:${server}`, kind: "app", name: APP_EXTRAS[server] };
  let connector = /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(server) || server.startsWith("claude_ai_");
  return { id: `server:${server}`, kind: connector ? "connector" : "project", name: server.replace(/^claude_ai_/, "") };
}
var Startup = class {
  count;
  parts = /* @__PURE__ */ new Map();
  constructor(count) {
    this.count = count;
  }
  add(owner, from, text, tool) {
    let part = this.parts.get(owner.id) ?? { ...owner, tokens: 0, tools: 0, from: {}, names: [] };
    this.parts.set(owner.id, part), part.from[from] = (part.from[from] ?? 0) + this.count(text), tool && (part.tools++, part.names.push(tool.split("__").pop()));
  }
  drop(from) {
    for (let p of this.parts.values())
      delete p.from[from];
  }
  /** After /compact the lists are sent anew, and logged anew. */
  restart() {
    for (let from of ["names", "instructions", "skills", "agents"])
      this.drop(from);
    for (let p of this.parts.values())
      p.tools = 0, p.names = [];
  }
  /** True when the attachment is start-up text. */
  read(a) {
    if (a.type === "prompt_snapshot") {
      if (!a.tools?.length)
        return !0;
      this.drop("prompt"), this.drop("schemas"), this.add({ id: "claude", kind: "claude", name: "Claude Code's own instructions" }, "prompt", (a.systemPrompt ?? []).join(`
`));
      for (let t of a.tools)
        this.add(ownerOfTool(t.name), "schemas", JSON.stringify({ name: t.name, description: t.description, input_schema: t.schema }), t.name);
      return !0;
    }
    if (a.type === "deferred_tools_delta") {
      for (let line of a.addedLines ?? [])
        this.add(ownerOfTool(line.split(/[:\s]/)[0]), "names", `${line}
`, line.split(/[:\s]/)[0]);
      return !0;
    }
    if (a.type === "mcp_instructions_delta")
      return (a.addedBlocks ?? []).forEach((block, i) => {
        let owner = ownerOfServer((a.addedNames ?? [])[i] ?? "?"), title = /^This connector is named "([^"]+)"/m.exec(block)?.[1];
        this.add(owner, "instructions", block), title && (this.parts.get(owner.id).name = title);
      }), !0;
    if (a.type === "skill_listing" && typeof a.content == "string") {
      for (let entry of a.content.split(/\n(?=- )/)) {
        let group = /^- ([\w-]+):[\w-]+/.exec(entry)?.[1], owner = (group && this.parts.has(`server:${group}`) ? ownerOfServer(group) : null) ?? (group ? pluginOwner(group) : { id: "skills", kind: "claude", name: "Built-in and project skills" });
        this.add(owner, "skills", entry);
      }
      return !0;
    }
    if (a.type === "agent_listing_delta") {
      for (let line of a.addedLines ?? []) {
        let group = /^- ([\w-]+):[\w-]+:/.exec(line)?.[1];
        this.add(group ? pluginOwner(group) : { id: "agents", kind: "claude", name: "Helper agents" }, "agents", line);
      }
      return !0;
    }
    return !1;
  }
  list() {
    return Array.from(this.parts.values(), ({ from, names, ...p }) => ({
      ...p,
      toolNames: names,
      tokens: Object.values(from).reduce((a, b) => a + b, 0)
    })).filter((p) => p.tokens > 0);
  }
};
function pluginOwner(group) {
  return { id: `plugin:${plain(group.replace(/^plugin_(.+)_[^_]+$/, "$1"))}`, kind: "plugin", name: group.replace(/^plugin_(.+)_[^_]+$/, "$1").replace(/_/g, "-") };
}
function usedPart(tool, input) {
  let named = tool === "Skill" ? input.skill : tool === "Agent" ? input.subagent_type : void 0, group = typeof named == "string" ? /^([\w-]+):/.exec(named)?.[1] : void 0;
  return group ? pluginOwner(group).id : ownerOfTool(tool).id;
}
function advise(parts, uses) {
  let twice = /* @__PURE__ */ new Map(), used = (p) => uses.get(p.id) ?? 0, shared = parts.filter((p) => (p.kind === "connector" || p.kind === "plugin") && p.tools >= 5);
  for (let a of shared)
    for (let b of shared) {
      if (a === b || twice.has(b.id))
        continue;
      let names = new Set(b.toolNames);
      a.toolNames.filter((t) => names.has(t)).length < a.tools * 0.8 || (used(a) < used(b) || used(a) === used(b) && a.tokens >= b.tokens) && twice.set(a.id, b.name);
    }
  let otherShell = { "tool:PowerShell": "tool:Bash", "tool:Bash": "tool:PowerShell" };
  return parts.map(({ toolNames: _names, ...p }) => {
    let n = uses.get(p.id) ?? 0, shell = otherShell[p.id];
    if (shell && n === 0 && (uses.get(shell) ?? 0) >= 5 && parts.some((o) => o.id === shell))
      return { ...p, uses: n, advice: "off-too", why: `not used, ${shell.slice(5)} is` };
    let with_ = (advice, why) => ({ ...p, uses: n, advice, why });
    return p.id === `server:${OURS}` || p.id === `plugin:${PLUGIN}` ? with_("keep", "CTXbuddy") : twice.has(p.id) ? with_("off", `the same tools as ${twice.get(p.id)}`) : p.kind === "connector" || p.kind === "plugin" ? n === 0 ? with_("off", "not used") : with_("keep", `used ${n} time${n === 1 ? "" : "s"}`) : p.kind === "tool" ? n === 0 && OPTIONAL_TOOLS.has(p.name) ? with_("off-too", "not used") : with_("keep", n ? `used ${n} time${n === 1 ? "" : "s"}` : "part of Claude Code") : p.kind === "app" && p.id !== "app" ? n === 0 ? with_("off-too", "not used") : with_("keep", `used ${n} time${n === 1 ? "" : "s"}`) : with_("keep", p.kind === "project" ? "set up for this project" : "always needed");
  }).sort((a, b) => b.tokens - a.tokens);
}
var settingsFile = (root) => path.join(root, ".claude", "settings.local.json"), recordFile = (root) => path.join(storeDir(), "slim", `${path.resolve(root).replace(/[^a-zA-Z0-9]/g, "-")}.json`);
async function readJson(file) {
  let raw = await fs.readFile(file, "utf-8").catch((e) => {
    if (e.code === "ENOENT")
      return null;
    throw e;
  });
  if (!raw?.trim())
    return null;
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`${file} is not valid JSON; fix it first. Nothing was changed.`);
  }
}
function without(settings, added) {
  let next = structuredClone(settings);
  next.deniedMcpServers && (next.deniedMcpServers = next.deniedMcpServers.filter((s) => !added.servers.includes(s.serverName ?? ""))), next.deniedMcpServers?.length || delete next.deniedMcpServers;
  for (let p of added.plugins)
    next.enabledPlugins?.[p] === !1 && delete next.enabledPlugins[p];
  return next.enabledPlugins && Object.keys(next.enabledPlugins).length === 0 && delete next.enabledPlugins, next.permissions?.deny && (next.permissions.deny = next.permissions.deny.filter((r) => !added.deny.includes(r))), next.permissions?.deny?.length === 0 && delete next.permissions.deny, next.permissions && Object.keys(next.permissions).length === 0 && delete next.permissions, next;
}
async function pluginNames(plugin, home) {
  let user = await readJson(path.join(home, ".claude", "settings.json")).catch(() => null), known = Object.keys(user?.enabledPlugins ?? {}).filter((k) => plain(k.split("@")[0]) === plugin);
  return known.length > 0 ? known : [`${plugin}@inline`];
}
async function switchOff(root, parts, home, first) {
  let before = await readJson(settingsFile(root)) ?? {}, earlier = await readJson(recordFile(root)).catch(() => null), next = earlier ? without(before, earlier) : structuredClone(before), added = { servers: [], plugins: [], deny: [], at: (/* @__PURE__ */ new Date()).toISOString(), first: earlier?.first ?? first };
  for (let p of parts)
    if (p.id.startsWith("server:")) {
      let server = p.id.slice(7);
      next.deniedMcpServers?.some((s) => s.serverName === server) || added.servers.push(server), next.permissions?.deny?.includes(`mcp__${server}__*`) || added.deny.push(`mcp__${server}__*`);
    } else if (p.id.startsWith("plugin:")) {
      let plugin = p.id.slice(7);
      for (let name of await pluginNames(plugin, home))
        next.enabledPlugins?.[name] === void 0 && added.plugins.push(name);
      p.tools > 0 && !next.permissions?.deny?.includes(`mcp__plugin_${plugin}_*`) && added.deny.push(`mcp__plugin_${plugin}_*`);
    } else p.id.startsWith("tool:") && !next.permissions?.deny?.includes(p.id.slice(5)) && added.deny.push(p.id.slice(5));
  return added.servers.length && (next.deniedMcpServers = [...next.deniedMcpServers ?? [], ...added.servers.map((serverName) => ({ serverName }))]), added.plugins.length && (next.enabledPlugins = { ...next.enabledPlugins, ...Object.fromEntries(added.plugins.map((p) => [p, !1])) }), added.deny.length && (next.permissions = { ...next.permissions, deny: [...next.permissions?.deny ?? [], ...added.deny] }), await writeWhole(recordFile(root), JSON.stringify(added)), await fs.mkdir(path.join(root, ".claude"), { recursive: !0 }), await fs.writeFile(settingsFile(root), `${JSON.stringify(next, null, 2)}
`, "utf-8"), added;
}
async function switchedOff(root) {
  let added = await readJson(recordFile(root)).catch(() => null);
  return added?.at && added.first ? { at: Date.parse(added.at), first: added.first } : null;
}
async function switchBackOn(root) {
  let added = await readJson(recordFile(root)).catch(() => null);
  if (!added)
    return !1;
  let settings = await readJson(settingsFile(root));
  return settings && await fs.writeFile(settingsFile(root), `${JSON.stringify(without(settings, added), null, 2)}
`, "utf-8"), await fs.rm(recordFile(root), { force: !0 }), !0;
}
export {
  OPTIONAL_TOOLS,
  Startup,
  advise,
  ownerOfServer,
  ownerOfTool,
  switchBackOn,
  switchOff,
  switchedOff,
  usedPart
};
