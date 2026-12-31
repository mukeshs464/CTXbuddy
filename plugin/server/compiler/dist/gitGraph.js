// packages/compiler/dist/gitGraph.js
import { execFile } from "node:child_process";
import { promisify } from "node:util";
var execFileAsync = promisify(execFile);
async function readPastCommits(repoRoot, maxCommits = 400) {
  try {
    let { stdout } = await execFileAsync("git", ["-c", "core.quotepath=off", "log", `--max-count=${maxCommits}`, "--no-merges", "--relative", "--name-only", "--pretty=format:%x01%s%x02"], { cwd: repoRoot, maxBuffer: 20971520 });
    return stdout.split("").slice(1).map((block) => {
      let [message, names = ""] = block.split("");
      return { message, files: names.split(/\r?\n/).filter(Boolean) };
    });
  } catch {
    return [];
  }
}
async function mineGitCoChanges(repoRoot, maxCommits = 150) {
  try {
    let { stdout } = await execFileAsync("git", [
      "log",
      `--max-count=${maxCommits}`,
      "--name-only",
      "--pretty=format:---COMMIT---"
    ], { cwd: repoRoot, maxBuffer: 5242880 }), commits = stdout.split("---COMMIT---").map((block) => block.split(/\r?\n/).map((line) => line.trim().replace(/\\/g, "/")).filter(Boolean)).filter((files) => files.length >= 2 && files.length <= 20), pairCounts = /* @__PURE__ */ new Map();
    for (let files of commits) {
      let unique = Array.from(new Set(files)).sort(), commitWeight = 1 / Math.sqrt(unique.length);
      for (let i = 0; i < unique.length; i++)
        for (let j = i + 1; j < unique.length; j++) {
          let key = `${unique[i]}|||${unique[j]}`;
          pairCounts.set(key, (pairCounts.get(key) ?? 0) + commitWeight);
        }
    }
    let pairs = [];
    for (let [key, rawWeight] of pairCounts.entries()) {
      if (rawWeight < 0.7)
        continue;
      let [fileA, fileB] = key.split("|||");
      pairs.push({
        fileA,
        fileB,
        weight: Math.min(1, rawWeight / 5)
      });
    }
    return pairs;
  } catch {
    return [];
  }
}
export {
  mineGitCoChanges,
  readPastCommits
};
