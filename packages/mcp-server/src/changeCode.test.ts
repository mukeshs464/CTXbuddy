import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { runPlain } from "./runCommand.js";
import { claudeLogDir } from "./report.js";
import { removeWhenCounted } from "./testFolder.js";

const dist = path.dirname(fileURLToPath(import.meta.url));
let tmp: string;
let repo: string;
let client: Client;

before(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), "ctx-change-"));
  repo = path.join(tmp, "repo");
  await fs.mkdir(path.join(repo, "app"), { recursive: true });
  await fs.writeFile(path.join(repo, "app", "add.js"), "function add(a, b) {\n  return a - b;\n}\n\nmodule.exports = { add };\n");
  await fs.writeFile(path.join(repo, "app", "add.test.js"), 'const { add } = require("./add");\nrequire("node:test")("adds", () => require("node:assert").equal(add(1, 2), 3));\n');
  client = new Client({ name: "test", version: "1" });
  const env = { ...process.env, CTX_COMPILE_HOME: path.join(tmp, "home") } as Record<string, string>;
  delete env.NODE_TEST_CONTEXT;
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(dist, "index.js")], env, stderr: "ignore" }));
});
after(async () => {
  await client.close();
  await removeWhenCounted(tmp);
});

async function change(args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const r = await client.callTool({ name: "change_code", arguments: { repoPath: repo, ...args } });
  return { text: (r.content as Array<{ text: string }>)[0].text, isError: Boolean(r.isError) };
}
const source = () => fs.readFile(path.join(repo, "app", "add.js"), "utf-8");

test("a wrong fix shows the failure, the right one only that it passed", async () => {
  const wrong = await change({ edits: [{ symbol: "add", code: "function add(a, b) {\n  return a * b;\n}" }], test: "node --test", testFolder: "app" });
  assert.equal(wrong.isError, true);
  assert.match(wrong.text, /^Written: app\/add\.js:1-3\nTests: FAILED \(exit 1\)/);
  assert.match(wrong.text, /adds/);
  const right = await change({ edits: [{ filePath: "app/add.js", find: "a * b", code: "a + b" }], test: "node --test", testFolder: "app" });
  assert.equal(right.isError, false, right.text);
  assert.match(right.text, /Tests: PASSED/);
  assert.ok(right.text.length < 900, right.text);
  assert.match(await source(), /a \+ b/);
});

test("only a plain test command runs, and only inside the repository", async () => {
  const no = await change({ edits: [{ filePath: "app/add.js", find: "a + b", code: "b + a" }], test: "npm test; echo hacked > hacked.txt" });
  assert.match(no.text, /Tests not run: only one plain test/);
  assert.equal(no.isError, true);
  await assert.rejects(fs.access(path.join(repo, "hacked.txt")));
  const before = await source();
  const out = await change({ edits: [{ filePath: "app/add.js", find: "b + a", code: "1" }], test: "npm test", testFolder: ".." });
  assert.match(out.text, /outside the repository; nothing was written/);
  assert.equal(await source(), before);
});

test("it cannot answer for the person in a check of the app", async () => {
  const before = await source();
  const started = await change({ edits: [{ filePath: "app/add.js", find: "b + a", code: "1" }], test: "java -jar devbuddy-agent.jar consistency check --repo ." });
  assert.match(started.text, /needs a yes on DevBuddy's page.*Nothing was written/);
  const checks = path.join(tmp, "home", "checks", "0123456789abcdef");
  await fs.mkdir(checks, { recursive: true });
  const remembered = await change({ repoPath: path.join(tmp, "home"), edits: [{ filePath: "checks/0123456789abcdef/remembered.json", code: "{}" }] });
  assert.match(remembered.text, /belongs to DevBuddy's question/);
  assert.deepEqual(await fs.readdir(checks), []);
  assert.equal(await source(), before);
});

test("a command that takes too long is stopped with what it started", async () => {
  await fs.writeFile(path.join(repo, "slow.js"), 'console.log("started"); setTimeout(() => {}, 60000);\n');
  const at = Date.now();
  const r = await runPlain("node slow.js", repo, 1500);
  assert.equal(r.timedOut, true);
  assert.match(r.raw, /started/);
  assert.ok(Date.now() - at < 20_000);
});

test("setup asks before it switches anything off, and does it with --slim", async () => {
  const root = path.join(tmp, "shop");
  const home = path.join(tmp, "user");
  await fs.mkdir(root);
  const logs = claudeLogDir(root, home);
  await fs.mkdir(logs, { recursive: true });
  const chat = (i: number) =>
    [
      { attachment: { type: "deferred_tools_delta", addedLines: Array.from({ length: 30 }, (_, t) => `mcp__claude_ai_Gmail__mail_${t}`) } },
      { type: "user", uuid: `u${i}`, message: { role: "user", content: "hello" } },
      { type: "assistant", uuid: `a${i}`, timestamp: new Date().toISOString(), message: { id: `m${i}`, role: "assistant", model: "claude-opus-5-6", usage: { output_tokens: 1, cache_creation_input_tokens: 9000 }, content: [{ type: "text", text: "Hi." }] } },
    ].map((l) => JSON.stringify(l)).join("\n");
  const setup = (...args: string[]) =>
    spawnSync(process.execPath, [path.join(dist, "cli.js"), "setup", root, "--no-panel", "--no-statusline", ...args], { encoding: "utf-8", env: { ...process.env, HOME: home, USERPROFILE: home, CTX_COMPILE_HOME: path.join(tmp, "home") } }).stdout;
  const denied = async () => JSON.parse(await fs.readFile(path.join(root, ".claude", "settings.local.json"), "utf-8")).deniedMcpServers;

  await fs.writeFile(path.join(logs, "1.jsonl"), chat(1));
  assert.match(setup("--slim"), /After 3 chats here/);
  assert.equal(await denied(), undefined, "one chat is too little to judge by");
  for (const i of [2, 3]) await fs.writeFile(path.join(logs, `${i}.jsonl`), chat(i));
  // Nobody is there to answer.
  assert.match(setup(), /Never used in 3 chats here[\s\S]*Gmail[\s\S]*Nothing was switched off/);
  assert.equal(await denied(), undefined);
  assert.doesNotMatch(setup("--no-slim"), /Never used/);
  assert.match(setup("--slim"), /Switched off in this project only/);
  assert.deepEqual(await denied(), [{ serverName: "claude_ai_Gmail" }]);
});
