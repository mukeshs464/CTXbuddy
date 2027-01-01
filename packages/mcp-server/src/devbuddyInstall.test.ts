import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { installDevBuddy, notInstalled, programList, type ProgramList } from "./devbuddyInstall.js";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** The same form that scripts/pack-devbuddy.mjs writes. */
function packed(dir: string, files: Record<string, Buffer>, parts: number): ProgramList {
  const records = Object.entries(files).map(([name, data]) => {
    const head = Buffer.alloc(10);
    head.writeUInt16LE(Buffer.byteLength(name), 0);
    head.writeUInt32LE(data.length, 2);
    head.writeUInt32LE(crc32(data), 6);
    return Buffer.concat([head, Buffer.from(name), data]);
  });
  const whole = Buffer.concat(records);
  const small = zlib.brotliCompressSync(whole, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 } });
  const each = Math.ceil(small.length / parts);
  const list = Array.from({ length: parts }, (_, i) => {
    const data = small.subarray(i * each, (i + 1) * each);
    fs.writeFileSync(path.join(dir, `p${i}.bin`), data);
    return { name: `p${i}.bin`, size: data.length, sha256: sha(data) };
  });
  return { commit: "abcdef1", files: records.length, unpacked: { size: whole.length, sha256: sha(whole) }, parts: list };
}

/** zlib.crc32 is not in Node 20. */
function crc32(data: Buffer): number {
  let c = ~0;
  for (const b of data) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return ~c >>> 0;
}

async function inStore(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ctx-devbuddy-"));
  const before = process.env.CTX_COMPILE_HOME;
  process.env.CTX_COMPILE_HOME = path.join(dir, "home");
  try {
    await run(dir);
  } finally {
    if (before === undefined) delete process.env.CTX_COMPILE_HOME;
    else process.env.CTX_COMPILE_HOME = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const FILES = {
  "META-INF/MANIFEST.MF": Buffer.from("Manifest-Version: 1.0\r\n"),
  "com/": Buffer.alloc(0),
  "com/Größe.class": Buffer.from("same text ".repeat(5000)),
  "com/noise.bin": Buffer.from(Array.from({ length: 70_000 }, (_, i) => (i * i * 31 + (i >> 3)) & 255)),
};

test("the parts become one jar that other programs can read", async () => {
  await inStore(async (dir) => {
    const list = packed(dir, FILES, 3);
    const jar = await installDevBuddy(() => undefined, { list, source: dir });
    const code = "import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps([z.testzip(), {i.filename.encode('unicode_escape').decode(): i.file_size for i in z.infolist()}]))";
    const r = spawnSync(process.platform === "win32" ? "python" : "python3", ["-I", "-c", code, jar], { encoding: "utf-8", windowsHide: true });
    assert.equal(r.status, 0, r.stderr);
    const [bad, sizes] = JSON.parse(r.stdout);
    assert.equal(bad, null);
    assert.deepEqual(Object.values(sizes), Object.values(FILES).map((b) => b.length));
    assert.deepEqual(Object.keys(sizes)[0], "META-INF/MANIFEST.MF");
    // A second time nothing is fetched.
    assert.equal(await installDevBuddy(() => assert.fail("fetched again"), { list, source: path.join(dir, "gone") }), jar);
  });
});

test("a changed part is refused and nothing is left behind", async () => {
  await inStore(async (dir) => {
    const list = packed(dir, FILES, 2);
    const file = path.join(dir, "p1.bin");
    const data = fs.readFileSync(file);
    data[5] ^= 1;
    fs.writeFileSync(file, data);
    await assert.rejects(installDevBuddy(() => undefined, { list, source: dir }), /p1\.bin could not be fetched: its checksum is wrong/);
    // Right parts of another program: the sum of all of it is checked too.
    const other = packed(dir, FILES, 2);
    await assert.rejects(installDevBuddy(() => undefined, { list: { ...other, unpacked: { ...other.unpacked, sha256: "0".repeat(64) } }, source: dir }), /not what was packed/);
    assert.deepEqual(fs.readdirSync(path.join(process.env.CTX_COMPILE_HOME!, "devbuddy")), []);
  });
});

test("the message names the size and asks for a yes first", () => {
  const list = programList();
  assert.ok(list && list.parts.every((p) => p.size < 50_000_000 && /^[0-9a-f]{64}$/.test(p.sha256)));
  const text = notInstalled("ctx", list);
  assert.match(text, /\d+ MB/);
  assert.match(text, /after a yes run this.*ctx devbuddy install/);
});

test("in the plugin, setup writes only what describes the app, and --check-app only the blocks on secret files", async () => {
  await inStore(async (dir) => {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ scripts: { start: "node server.js" }, dependencies: { express: "4" } }));
    fs.writeFileSync(path.join(dir, "server.js"), 'const app = require("express")();\napp.get("/a", (q, s) => s.send("a"));\napp.listen(3000);\n');
    const cli = fileURLToPath(new URL("../../../plugin/server/mcp-server/dist/cli.js", import.meta.url)); // as people get it
    const run = (...args: string[]) => {
      const r = spawnSync(process.execPath, [cli, "setup", dir, ...args], { encoding: "utf-8", windowsHide: true });
      assert.equal(r.status, 0, r.stderr);
    };
    const made = () => fs.readdirSync(dir).filter((f) => !["package.json", "server.js", "home", ".git"].includes(f));
    run("--no-slim");
    assert.deepEqual(made(), ["devbuddy.yml"]);
    spawnSync("git", ["init", "-q"], { cwd: dir, windowsHide: true });
    run("--check-app");
    assert.deepEqual(made().sort(), [".claude", "devbuddy.yml"]);
    const settings = JSON.parse(fs.readFileSync(path.join(dir, ".claude/settings.local.json"), "utf-8"));
    assert.deepEqual(Object.keys(settings), ["permissions"]);
    assert.ok(settings.permissions.deny.length > 0);
  });
});
