/** Makes a Git repository of the shop, with one branch per fix and pull request: `node make-repo.mjs <new folder>` */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FIXES, FORGOTTEN, PLANTED, PULLS } from "./fixes.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function makeRepo(dir) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);
  fs.cpSync(path.join(HERE, "app"), dir, { recursive: true, filter: (f) => !/node_modules|\.db$|[\\/]\.perf/.test(f) });
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=leaky-shop", "-c", "user.email=shop@example.test", "-c", "core.autocrlf=false", "-c", "commit.gpgsign=false", ...args], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
  /** The changed files with their new text. */
  const changed = (edits, name) => {
    const files = new Map();
    for (const [file, from, to] of edits) {
      const text = from === null ? "" : (files.get(file) ?? fs.readFileSync(path.join(dir, file), "utf-8").replace(/\r\n/g, "\n"));
      if (from !== null && !text.includes(from)) throw new Error(`${name}: "${from}" is not in ${file}`);
      files.set(file, from === null ? to : text.replace(from, () => to));
    }
    return files;
  };
  git("init", "-q", "-b", "main");
  for (const [file, text] of changed(PLANTED, "main")) fs.writeFileSync(path.join(dir, file), text);
  const [forgotten, text] = FORGOTTEN;
  fs.writeFileSync(path.join(dir, forgotten), text);
  git("add", "-A");
  git("commit", "-qm", "leaky-shop, with planted holes");
  git("rm", "-q", forgotten);
  git("commit", "-qm", "Remove the deploy script");
  // All branches in one go: starting Git several times for each one takes a minute on Windows.
  const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const now = Math.floor(Date.now() / 1000);
  const branches = [...FIXES, ...PULLS.filter((p) => p.edits)].map(
    (fix) =>
      `commit refs/heads/${fix.branch}\ncommitter leaky-shop <shop@example.test> ${now} +0000\n${data(fix.branch)}from refs/heads/main^0\n` +
      [...changed(fix.edits, fix.branch)].map(([file, text]) => `M 100644 inline ${file}\n${data(text)}`).join("")
  );
  execFileSync("git", ["fast-import", "--quiet"], { cwd: dir, input: branches.join("\n"), stdio: ["pipe", "ignore", "pipe"] });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) throw new Error("node make-repo.mjs <new folder>");
  makeRepo(path.resolve(process.argv[2]));
  console.log(`Made ${path.resolve(process.argv[2])}`);
}
