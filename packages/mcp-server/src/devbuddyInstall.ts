/**
 * DevBuddy's program for people who have only the plugin: fetched once, when a person agrees.
 *
 * `devbuddy.json` is part of CTXbuddy and lists the parts with their checksums, so a changed or
 * damaged download is never run. `scripts/pack-devbuddy.mjs` makes the parts; here they become one jar.
 */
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

const SOURCE = "https://raw.githubusercontent.com/mukeshs464/CTXbuddy/devbuddy-program";
const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface ProgramList {
  /** DevBuddy's commit it was built from. */
  commit: string;
  files: number;
  unpacked: { size: number; sha256: string };
  parts: Array<{ name: string; size: number; sha256: string }>;
}

export function programList(): ProgramList | null {
  try {
    return JSON.parse(readFileSync(path.resolve(HERE, "../devbuddy.json"), "utf-8")) as ProgramList;
  } catch {
    return null;
  }
}

const jarPath = (list: ProgramList) => path.join(storeDir(), "devbuddy", `${list.commit.slice(0, 7)}-${list.unpacked.sha256.slice(0, 8)}`, "devbuddy-agent.jar");

/** The jar that `devbuddy install` made, if it is the one this version of CTXbuddy belongs to. */
export function installedJar(list = programList()): string | null {
  return list && existsSync(jarPath(list)) ? jarPath(list) : null;
}

const megabytes = (bytes: number) => `${Math.round(bytes / 1e6)} MB`;

/** What to say when a tool needs DevBuddy and it is not there. */
export function notInstalled(cli: string, list = programList()): string {
  if (!list) return "DevBuddy is not built. Set DEVBUDDY_JAR to devbuddy-agent.jar, or build it next to CTXbuddy.";
  const size = list.parts.reduce((n, p) => n + p.size, 0);
  return `DevBuddy is not on this computer yet. It is one download of ${megabytes(size)} from CTXbuddy's GitHub and needs Java 21 or newer. Ask the person if that is fine; after a yes run this, which takes a few minutes: ${cli} devbuddy install`;
}

export function javaVersion(java = process.env.DEVBUDDY_JAVA || "java"): number {
  const r = spawnSync(java, ["-version"], { encoding: "utf-8", windowsHide: true });
  return Number(/version "(\d+)/.exec(`${r.stderr}${r.stdout}`)?.[1] ?? 0);
}

/** One part, checked. From the internet, or from a folder for computers without it. */
async function part(source: string, p: ProgramList["parts"][number], to: string): Promise<void> {
  let why = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      let data: Buffer;
      if (/^https:\/\//.test(source)) {
        const res = await fetch(`${source}/${p.name}`, { signal: AbortSignal.timeout(600_000) });
        if (!res.ok) throw new Error(`the server answered ${res.status}`);
        data = Buffer.from(await res.arrayBuffer());
      } else data = await fs.readFile(path.join(source, p.name));
      if (data.length !== p.size || createHash("sha256").update(data).digest("hex") !== p.sha256) throw new Error("its checksum is wrong");
      return await fs.writeFile(to, data);
    } catch (e) {
      why = (e as Error).message;
    }
  }
  throw new Error(`${p.name} could not be fetched: ${why}`);
}

/** Reads the packed records (name, size, checksum, data) and writes them as a jar. */
async function* jarOf(source: AsyncIterable<Buffer>, list: ProgramList): AsyncGenerator<Buffer> {
  const whole = createHash("sha256");
  const central: Buffer[] = [];
  let at = 0;
  let size = 0;
  let waiting: Buffer[] = [];
  let have = 0;
  /** The next whole record, once enough has arrived. */
  let need = 10;
  for await (const chunk of source) {
    whole.update(chunk);
    size += chunk.length;
    waiting.push(chunk);
    have += chunk.length;
    while (have >= need) {
      let buffer = waiting.length === 1 ? waiting[0] : Buffer.concat(waiting);
      const nameLength = buffer.readUInt16LE(0);
      const length = buffer.readUInt32LE(2);
      const total = 10 + nameLength + length;
      if (have < total) {
        waiting = [buffer];
        need = total;
        break;
      }
      const name = buffer.subarray(10, 10 + nameLength);
      const data = buffer.subarray(10 + nameLength, total);
      const packed = zlib.deflateRawSync(data, { level: 6 });
      const smaller = packed.length < length;
      const body = smaller ? packed : data;
      // Common fields of both headers: version, flags (names are UTF-8), method, time, date, checksum, sizes, name.
      const fields = Buffer.alloc(26);
      fields.writeUInt16LE(20, 0);
      fields.writeUInt16LE(0x800, 2);
      fields.writeUInt16LE(smaller ? 8 : 0, 4);
      fields.writeUInt16LE(0x21, 8); // 1980-01-01
      fields.writeUInt32LE(buffer.readUInt32LE(6), 10);
      fields.writeUInt32LE(body.length, 14);
      fields.writeUInt32LE(length, 18);
      fields.writeUInt16LE(nameLength, 22);
      const entry = Buffer.alloc(46);
      entry.write("PK\x01\x02", 0, "latin1");
      entry.writeUInt16LE(45, 4);
      fields.copy(entry, 6);
      entry.writeUInt32LE(at, 42);
      central.push(entry, Buffer.from(name));
      const written = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), fields, name, body]);
      at += written.length;
      yield written;
      buffer = buffer.subarray(total);
      waiting = [buffer];
      have -= total;
      need = 10;
    }
  }
  if (have !== 0 || central.length / 2 !== list.files || size !== list.unpacked.size || whole.digest("hex") !== list.unpacked.sha256) {
    throw new Error("what was unpacked is not what was packed");
  }
  const directory = Buffer.concat(central);
  const count = BigInt(list.files);
  // More than 65,535 files need the larger ending, with a pointer to it; the old one says "look there".
  const big = Buffer.alloc(56);
  big.write("PK\x06\x06", 0, "latin1");
  big.writeBigUInt64LE(44n, 4);
  big.writeUInt16LE(45, 12);
  big.writeUInt16LE(45, 14);
  big.writeBigUInt64LE(count, 24);
  big.writeBigUInt64LE(count, 32);
  big.writeBigUInt64LE(BigInt(directory.length), 40);
  big.writeBigUInt64LE(BigInt(at), 48);
  const pointer = Buffer.alloc(20);
  pointer.write("PK\x06\x07", 0, "latin1");
  pointer.writeBigUInt64LE(BigInt(at + directory.length), 8);
  pointer.writeUInt32LE(1, 16);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", 0, "latin1");
  end.fill(0xff, 8, 20);
  yield directory;
  yield big;
  yield pointer;
  yield end;
}

export async function installDevBuddy(say: (line: string) => void, options: { list?: ProgramList | null; source?: string } = {}): Promise<string> {
  const list = options.list === undefined ? programList() : options.list;
  if (!list) throw new Error("This copy of CTXbuddy does not know where DevBuddy's program is.");
  const jar = jarPath(list);
  if (existsSync(jar)) return jar;
  const source = options.source ?? process.env.CTX_DEVBUDDY_SOURCE ?? SOURCE;
  const folder = path.dirname(jar);
  await fs.mkdir(path.dirname(folder), { recursive: true });
  const work = await fs.mkdtemp(path.join(path.dirname(folder), "new-"));
  try {
    for (const [i, p] of list.parts.entries()) {
      say(`Fetching part ${i + 1} of ${list.parts.length} (${megabytes(p.size)})`);
      await part(source, p, path.join(work, p.name));
    }
    say("Checksums are right. Putting the program together");
    const made = path.join(work, "devbuddy-agent.jar");
    async function* packed(): AsyncGenerator<Buffer> {
      for (const p of list!.parts) for await (const chunk of createReadStream(path.join(work, p.name))) yield chunk as Buffer;
    }
    const out = await fs.open(made, "w");
    try {
      await pipeline(packed, zlib.createBrotliDecompress(), (s) => jarOf(s as AsyncIterable<Buffer>, list), async (s: AsyncIterable<Buffer>) => {
        // Many small writes are slow, so they are collected.
        let some: Buffer[] = [];
        let size = 0;
        for await (const b of s) {
          some.push(b);
          if ((size += b.length) > 4_000_000) {
            await out.writeFile(Buffer.concat(some));
            some = [];
            size = 0;
          }
        }
        await out.writeFile(Buffer.concat(some));
      });
    } finally {
      await out.close();
    }
    for (const p of list.parts) await fs.rm(path.join(work, p.name));
    // Under its own name only when it is complete.
    await fs.rename(work, folder).catch((e) => {
      if (!existsSync(jar)) throw e; // another chat was faster
    });
    return jar;
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

/** `ctx-compile devbuddy [install]` */
export async function devbuddyCommand(argv: string[], found: string | null, cli: string): Promise<number> {
  if (argv[0] && argv[0] !== "install") throw new Error("Usage: ctx-compile devbuddy [install]");
  const java = javaVersion();
  const missing = java >= 21 ? "" : `${java ? `Java ${java} is too old` : "Java was not found"}: DevBuddy needs Java 21 or newer, for example from https://adoptium.net`;
  if (!argv[0]) {
    console.log(found ? `DevBuddy is here: ${found}` : notInstalled(cli));
    if (missing) console.log(missing);
    return found && !missing ? 0 : 1;
  }
  const jar = await installDevBuddy((line) => console.log(line));
  console.log(`DevBuddy is ready: ${jar}`);
  if (missing) console.log(missing);
  return missing ? 1 : 0;
}
