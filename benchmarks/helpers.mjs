#!/usr/bin/env node
/**
 * How much text does a helper agent start with, before it has done anything?
 *
 *   node benchmarks/helpers.mjs [--claude <claude executable>]
 *
 * The real Claude Code runs against a stand-in for the API on this computer. The stand-in lets the
 * chat start one helper, and the helper run one command, so both of its requests are seen. The user
 * has 12 made-up connectors with 20 tools and some instructions each. Nothing costs money.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { countTokens } from "../packages/compiler/dist/tokenizer.js";
import { switchOff } from "../packages/mcp-server/dist/startup.js";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const at = process.argv.indexOf("--claude");
const claude = at > 0 ? process.argv[at + 1] : "claude";
const work = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-helpers-"));
const CONNECTORS = Array.from({ length: 12 }, (_, i) => `service${i}`);
const TASK = "HELPER-TASK";

const listen = async (answer) => {
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => answer(req, res, body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
};

function connector(name, message) {
  if (message.method === "initialize") {
    return { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: "1" }, instructions: `How to use ${name}: ${"look things up before you change them. ".repeat(30)}` };
  }
  const tool = (_, i) => ({ name: `${name}_tool_${i}`, description: `Does thing ${i} of ${name}`, inputSchema: { type: "object", properties: { id: { type: "string" } } } });
  return message.method === "tools/list" ? { tools: Array.from({ length: 20 }, tool) } : {};
}

async function measure(agent, slim) {
  const [project, home] = ["project", "home"].map((d) => path.join(work, `${agent.replace(":", "-")}-${slim}`, d));
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(path.join(home, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(project, "a.js"), "function a() { return 1; }\n");
  const plugin = agent.startsWith("ctxbuddy:");
  if (!plugin) execFileSync(process.execPath, [path.join(REPO, "packages/mcp-server/dist/cli.js"), "setup", project, "--no-statusline"], { stdio: "ignore" });
  if (slim) await switchOff(project, CONNECTORS.map((name) => ({ id: `server:${name}`, kind: "connector", name, tokens: 0, tools: 20 })), home);

  let chat;
  const helper = [];
  const api = await listen((req, res, body) => {
    if (!/\/messages(?:\?|$)/.test(req.url)) return res.end('{"input_tokens":1}');
    const r = JSON.parse(body);
    const size = countTokens(JSON.stringify([r.system, r.tools, r.messages]));
    const isHelper = JSON.stringify(r.messages[0]).includes(TASK);
    let call;
    if (r.tools?.length && isHelper) {
      if (helper.push(size) === 1) call = { name: "Bash", input: { command: "echo ready", description: "Say ready" } };
    } else if (r.tools?.length && chat === undefined) {
      chat = size;
      call = { name: "Agent", input: { description: "Do it", prompt: TASK, subagent_type: agent } };
    }
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    res.writeHead(200, { "content-type": "text/event-stream" });
    send("message_start", { message: { id: `msg_${id}`, type: "message", role: "assistant", model: r.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send("content_block_start", { index: 0, content_block: call ? { type: "tool_use", id: `toolu_${id}`, name: call.name, input: {} } : { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: call ? { type: "input_json_delta", partial_json: JSON.stringify(call.input) } : { type: "text_delta", text: "Done." } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: call ? "tool_use" : "end_turn" }, usage: { output_tokens: 1 } });
    send("message_stop", {});
    res.end();
  });
  const web = await listen((req, res, body) => {
    if (req.method !== "POST") return res.writeHead(405).end();
    const message = JSON.parse(body);
    if (message.id === undefined) return res.writeHead(202).end();
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: connector(req.url.slice(1), message) }));
  });
  const config = path.join(work, `${agent.replace(":", "-")}-${slim}.json`);
  fs.writeFileSync(config, JSON.stringify({ mcpServers: Object.fromEntries(CONNECTORS.map((n) => [n, { type: "http", url: `${web.url}/${n}` }])) }));
  const keep = ["SYSTEMROOT", "SystemRoot", "PATH", "PATHEXT", "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "ComSpec", "CLAUDE_CODE_GIT_BASH_PATH"];
  const env = {
    ...Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]])),
    HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CTX_COMPILE_HOME: path.join(home, "ctx"),
    ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: "not-a-real-key", ENABLE_TOOL_SEARCH: "true", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  };
  const args = [...(plugin ? ["--plugin-dir", path.join(REPO, "plugin")] : []), "-p", "Start the helper.", "--model", "claude-opus-5-6", "--mcp-config", config, "--allowedTools", "Bash", "Agent", "--settings", '{"enableAllProjectMcpServers":true}'];
  const out = await new Promise((resolve) => {
    const p = spawn(claude, args, { cwd: project, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let text = "";
    const stop = setTimeout(() => p.kill(), 60_000);
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (text += d));
    p.on("error", (e) => resolve(String(e)));
    p.on("close", () => (clearTimeout(stop), resolve(text)));
  });
  api.close();
  web.close();
  if (helper.length < 2) throw new Error(`${agent}: the helper sent ${helper.length} requests\n${out.slice(0, 600)}`);
  if (process.argv.includes("--show")) console.error(agent, { chat, helper });
  return { chat, first: helper[0], second: helper[1] };
}

try {
  console.log("| Helper | Its first request | Its second request |\n|---|---:|---:|");
  const n = (v) => v.toLocaleString("en-US");
  for (const [agent, slim, name] of [["general-purpose", false, "Claude Code's own helper"], ["ctx-builder", false, "`ctx-builder`"], ["ctx-builder", true, "`ctx-builder`, unused connectors switched off with `slim`"], ["ctxbuddy:ctx-builder", false, "`ctx-builder` of the plugin"]]) {
    const r = await measure(agent, slim);
    console.log(`| ${name} | ${n(r.first)} | ${n(r.second)} |`);
  }
} finally {
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
}
process.exit(0);
