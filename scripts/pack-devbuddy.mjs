#!/usr/bin/env node
/**
 * Packs DevBuddy's built program for the plugin, which fetches it once when it is first needed.
 *
 *   node scripts/pack-devbuddy.mjs <devbuddy-agent.jar> <commit it was built from> <output folder>
 *
 * A jar compresses each of its 100,000 files alone. Packed together they need less than half, and
 * the parts stay below the size that GitHub allows. `devbuddyInstall.ts` puts the jar together again.
 * The list of parts with their checksums goes to packages/mcp-server/devbuddy.json, which is committed.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const PART = 45_000_000;
const [jar, commit, out] = process.argv.slice(2);
if (!jar || !/^[0-9a-f]{7,40}$/.test(commit ?? "") || !out) {
  console.error("Usage: node scripts/pack-devbuddy.mjs <devbuddy-agent.jar> <commit> <output folder>");
  process.exit(1);
}
const zip = fs.readFileSync(jar);

/** The files in the jar. It has more than 65,535, so their number is in the larger (zip64) ending. */
function entries() {
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  let count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) {
    const big = Number(zip.readBigUInt64LE(end - 20 + 8));
    count = Number(zip.readBigUInt64LE(big + 32));
    at = Number(zip.readBigUInt64LE(big + 48));
  }
  const found = [];
  for (let i = 0; i < count; i++) {
    const [nameLength, extra, comment] = [28, 30, 32].map((o) => zip.readUInt16LE(at + o));
    const name = zip.toString("utf-8", at + 46, at + 46 + nameLength);
    found.push({ name, method: zip.readUInt16LE(at + 10), crc: zip.readUInt32LE(at + 16), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), at: zip.readUInt32LE(at + 42) });
    at += 46 + nameLength + extra + comment;
  }
  return found;
}
function dataOf(e) {
  const from = e.at + 30 + zip.readUInt16LE(e.at + 26) + zip.readUInt16LE(e.at + 28);
  const raw = zip.subarray(from, from + e.packed);
  const data = e.method === 0 ? raw : zlib.inflateRawSync(raw);
  if (data.length !== e.size || zlib.crc32(data) !== e.crc) throw new Error(`${e.name} is damaged`);
  return data;
}

// The manifest must stay first; files of one kind and place next to each other pack best.
const kind = (n) => (n.startsWith("META-INF/MANIFEST.MF") ? "" : path.extname(n) || "~");
// Folders are kept: some libraries look for their own folder in the jar.
const files = entries();
files.sort((a, b) => kind(a.name).localeCompare(kind(b.name)) || (a.name < b.name ? -1 : 1));

const whole = createHash("sha256");
let bytes = 0;
function* records() {
  for (const e of files) {
    const name = Buffer.from(e.name, "utf-8");
    const head = Buffer.alloc(10);
    head.writeUInt16LE(name.length, 0);
    head.writeUInt32LE(e.size, 2);
    head.writeUInt32LE(e.crc, 6);
    const record = Buffer.concat([head, name, dataOf(e)]);
    whole.update(record);
    bytes += record.length;
    yield record;
  }
}
const c = zlib.constants;
const brotli = zlib.createBrotliCompress({ params: { [c.BROTLI_PARAM_QUALITY]: Number(process.env.QUALITY ?? 9), [c.BROTLI_PARAM_LGWIN]: 24 } });
fs.mkdirSync(out, { recursive: true });
const parts = [];
await pipeline(Readable.from(records()), brotli, async (source) => {
  let have = [];
  let size = 0;
  const flush = () => {
    const data = Buffer.concat(have);
    const name = `devbuddy-${commit.slice(0, 7)}-${parts.length + 1}.bin`;
    fs.writeFileSync(path.join(out, name), data);
    parts.push({ name, size: data.length, sha256: createHash("sha256").update(data).digest("hex") });
    have = [];
    size = 0;
  };
  for await (const chunk of source) {
    have.push(chunk);
    if ((size += chunk.length) >= PART) flush();
  }
  if (size) flush();
});
const list = { commit, files: files.length, unpacked: { size: bytes, sha256: whole.digest("hex") }, parts };
fs.writeFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../packages/mcp-server/devbuddy.json"), `${JSON.stringify(list, null, 2)}\n`);
console.log(`${files.length} files, ${(bytes / 1e6).toFixed(0)} MB -> ${parts.length} parts, ${(parts.reduce((n, p) => n + p.size, 0) / 1e6).toFixed(0)} MB`);
