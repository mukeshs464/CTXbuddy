// packages/router/dist/perfEvidence.js
import fs from "node:fs/promises";
import path from "node:path";
import { parseEvidencePacket } from "../../contract/dist/index.js";
var MAX_FILES = 500, MAX_BYTES = 2 * 1024 * 1024;
async function listEvidence(repoPath) {
  let dir = path.join(repoPath, ".perf", "evidence"), names = [];
  try {
    names = (await fs.readdir(dir)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, MAX_FILES);
  } catch {
    return { repoPath, packets: [], skipped: [] };
  }
  let packets = [], skipped = [];
  for (let name of names) {
    let file = path.join(dir, name);
    try {
      let st = await fs.stat(file);
      if (!st.isFile() || st.size > MAX_BYTES) {
        skipped.push({ file: name, error: "not a file or too large" });
        continue;
      }
      let r = parseEvidencePacket(await fs.readFile(file, "utf-8"));
      r.ok ? packets.push(r.packet) : skipped.push({ file: name, error: r.error });
    } catch (e) {
      skipped.push({ file: name, error: e.message });
    }
  }
  return packets.sort((a, b) => b.createdAt.localeCompare(a.createdAt)), { repoPath, packets, skipped };
}
export {
  listEvidence
};
