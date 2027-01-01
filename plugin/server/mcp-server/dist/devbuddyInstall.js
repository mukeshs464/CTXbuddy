// packages/mcp-server/dist/devbuddyInstall.js
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { storeDir } from "./store.js";
var SOURCE = "https://raw.githubusercontent.com/mukeshs464/CTXbuddy/devbuddy-program", HERE = path.dirname(fileURLToPath(import.meta.url));
function programList() {
  try {
    return JSON.parse(readFileSync(path.resolve(HERE, "../devbuddy.json"), "utf-8"));
  } catch {
    return null;
  }
}
var jarPath = (list) => path.join(storeDir(), "devbuddy", `${list.commit.slice(0, 7)}-${list.unpacked.sha256.slice(0, 8)}`, "devbuddy-agent.jar");
function installedJar(list = programList()) {
  return list && existsSync(jarPath(list)) ? jarPath(list) : null;
}
var megabytes = (bytes) => `${Math.round(bytes / 1e6)} MB`;
function notInstalled(cli, list = programList()) {
  if (!list)
    return "DevBuddy is not built. Set DEVBUDDY_JAR to devbuddy-agent.jar, or build it next to CTXbuddy.";
  let size = list.parts.reduce((n, p) => n + p.size, 0);
  return `DevBuddy is not on this computer yet. It is one download of ${megabytes(size)} from CTXbuddy's GitHub and needs Java 21 or newer. Ask the person if that is fine; after a yes run this, which takes a few minutes: ${cli} devbuddy install`;
}
function javaVersion(java = process.env.DEVBUDDY_JAVA || "java") {
  let r = spawnSync(java, ["-version"], { encoding: "utf-8", windowsHide: !0 });
  return Number(/version "(\d+)/.exec(`${r.stderr}${r.stdout}`)?.[1] ?? 0);
}
async function part(source, p, to) {
  let why = "";
  for (let attempt = 0; attempt < 3; attempt++)
    try {
      let data;
      if (/^https:\/\//.test(source)) {
        let res = await fetch(`${source}/${p.name}`, { signal: AbortSignal.timeout(6e5) });
        if (!res.ok)
          throw new Error(`the server answered ${res.status}`);
        data = Buffer.from(await res.arrayBuffer());
      } else
        data = await fs.readFile(path.join(source, p.name));
      if (data.length !== p.size || createHash("sha256").update(data).digest("hex") !== p.sha256)
        throw new Error("its checksum is wrong");
      return await fs.writeFile(to, data);
    } catch (e) {
      why = e.message;
    }
  throw new Error(`${p.name} could not be fetched: ${why}`);
}
async function* jarOf(source, list) {
  let whole = createHash("sha256"), central = [], at = 0, size = 0, waiting = [], have = 0, need = 10;
  for await (let chunk of source)
    for (whole.update(chunk), size += chunk.length, waiting.push(chunk), have += chunk.length; have >= need; ) {
      let buffer = waiting.length === 1 ? waiting[0] : Buffer.concat(waiting), nameLength = buffer.readUInt16LE(0), length = buffer.readUInt32LE(2), total = 10 + nameLength + length;
      if (have < total) {
        waiting = [buffer], need = total;
        break;
      }
      let name = buffer.subarray(10, 10 + nameLength), data = buffer.subarray(10 + nameLength, total), packed = zlib.deflateRawSync(data, { level: 6 }), smaller = packed.length < length, body = smaller ? packed : data, fields = Buffer.alloc(26);
      fields.writeUInt16LE(20, 0), fields.writeUInt16LE(2048, 2), fields.writeUInt16LE(smaller ? 8 : 0, 4), fields.writeUInt16LE(33, 8), fields.writeUInt32LE(buffer.readUInt32LE(6), 10), fields.writeUInt32LE(body.length, 14), fields.writeUInt32LE(length, 18), fields.writeUInt16LE(nameLength, 22);
      let entry = Buffer.alloc(46);
      entry.write("PK", 0, "latin1"), entry.writeUInt16LE(45, 4), fields.copy(entry, 6), entry.writeUInt32LE(at, 42), central.push(entry, Buffer.from(name));
      let written = Buffer.concat([Buffer.from("PK", "latin1"), fields, name, body]);
      at += written.length, yield written, buffer = buffer.subarray(total), waiting = [buffer], have -= total, need = 10;
    }
  if (have !== 0 || central.length / 2 !== list.files || size !== list.unpacked.size || whole.digest("hex") !== list.unpacked.sha256)
    throw new Error("what was unpacked is not what was packed");
  let directory = Buffer.concat(central), count = BigInt(list.files), big = Buffer.alloc(56);
  big.write("PK", 0, "latin1"), big.writeBigUInt64LE(44n, 4), big.writeUInt16LE(45, 12), big.writeUInt16LE(45, 14), big.writeBigUInt64LE(count, 24), big.writeBigUInt64LE(count, 32), big.writeBigUInt64LE(BigInt(directory.length), 40), big.writeBigUInt64LE(BigInt(at), 48);
  let pointer = Buffer.alloc(20);
  pointer.write("PK\x07", 0, "latin1"), pointer.writeBigUInt64LE(BigInt(at + directory.length), 8), pointer.writeUInt32LE(1, 16);
  let end = Buffer.alloc(22);
  end.write("PK", 0, "latin1"), end.fill(255, 8, 20), yield directory, yield big, yield pointer, yield end;
}
async function installDevBuddy(say, options = {}) {
  let list = options.list === void 0 ? programList() : options.list;
  if (!list)
    throw new Error("This copy of CTXbuddy does not know where DevBuddy's program is.");
  let jar = jarPath(list);
  if (existsSync(jar))
    return jar;
  let source = options.source ?? process.env.CTX_DEVBUDDY_SOURCE ?? SOURCE, folder = path.dirname(jar);
  await fs.mkdir(path.dirname(folder), { recursive: !0 });
  let work = await fs.mkdtemp(path.join(path.dirname(folder), "new-"));
  try {
    for (let [i, p] of list.parts.entries())
      say(`Fetching part ${i + 1} of ${list.parts.length} (${megabytes(p.size)})`), await part(source, p, path.join(work, p.name));
    say("Checksums are right. Putting the program together");
    let made = path.join(work, "devbuddy-agent.jar");
    async function* packed() {
      for (let p of list.parts)
        for await (let chunk of createReadStream(path.join(work, p.name)))
          yield chunk;
    }
    let out = await fs.open(made, "w");
    try {
      await pipeline(packed, zlib.createBrotliDecompress(), (s) => jarOf(s, list), async (s) => {
        let some = [], size = 0;
        for await (let b of s)
          some.push(b), (size += b.length) > 4e6 && (await out.writeFile(Buffer.concat(some)), some = [], size = 0);
        await out.writeFile(Buffer.concat(some));
      });
    } finally {
      await out.close();
    }
    for (let p of list.parts)
      await fs.rm(path.join(work, p.name));
    return await fs.rename(work, folder).catch((e) => {
      if (!existsSync(jar))
        throw e;
    }), jar;
  } finally {
    await fs.rm(work, { recursive: !0, force: !0 });
  }
}
async function devbuddyCommand(argv, found, cli) {
  if (argv[0] && argv[0] !== "install")
    throw new Error("Usage: ctx-compile devbuddy [install]");
  let java = javaVersion(), missing = java >= 21 ? "" : `${java ? `Java ${java} is too old` : "Java was not found"}: DevBuddy needs Java 21 or newer, for example from https://adoptium.net`;
  if (!argv[0])
    return console.log(found ? `DevBuddy is here: ${found}` : notInstalled(cli)), missing && console.log(missing), found && !missing ? 0 : 1;
  let jar = await installDevBuddy((line) => console.log(line));
  return console.log(`DevBuddy is ready: ${jar}`), missing && console.log(missing), missing ? 1 : 0;
}
export {
  devbuddyCommand,
  installDevBuddy,
  installedJar,
  javaVersion,
  notInstalled,
  programList
};
