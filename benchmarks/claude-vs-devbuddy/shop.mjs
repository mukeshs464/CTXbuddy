/** Makes copies of the practice shop, and starts and stops them. */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The tickets, in the order they run. */
export const TASKS = ["orders", "search", "quote", "report", "visitor", "healthy"].map((name) => ({
  name,
  ...JSON.parse(fs.readFileSync(path.join(HERE, "tasks", name, "task.json"), "utf-8")),
}));

const lay = (from, dir) => fs.existsSync(from) && fs.cpSync(from, dir, { recursive: true });

/** The shop as the ticket finds it; with `change`, another known fix on top (tasks/<name>/fixes). */
export function writeShop(task, dir, change) {
  fs.cpSync(path.join(HERE, "app"), dir, { recursive: true });
  if (change === "good") return;
  lay(path.join(HERE, "tasks", task.name, "slow"), dir);
  if (change) lay(path.join(HERE, "tasks", task.name, "fixes", change), dir);
}

export function git(dir, ...args) {
  const fixed = ["user.name=corner-shop", "user.email=shop@example.test", "core.autocrlf=false", "commit.gpgsign=false"].flatMap((c) => ["-c", c]);
  return execFileSync("git", [...fixed, ...args], { cwd: dir, encoding: "utf-8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "pipe"] }).trim();
}

export const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

/** Starts `server.js` itself, not a script that the fix could have changed into something else. */
export async function startShop(dir) {
  const port = await freePort();
  const app = spawn(process.execPath, ["--no-warnings", "server.js"], { cwd: dir, env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
  let errors = "";
  app.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
  let ended = false;
  const end = new Promise((resolve) => app.once("exit", () => resolve((ended = true))));
  const base = `http://localhost:${port}`;
  const stop = async () => {
    if (!ended) app.kill();
    await end;
  };
  for (const until = Date.now() + 30_000; Date.now() < until && !ended; await new Promise((r) => setTimeout(r, 100))) {
    if (await fetch(`${base}/health`).then((r) => r.ok, () => false)) return { base, stop };
  }
  await stop();
  throw new Error(`the shop did not start. ${errors.trim().split("\n").slice(-3).join(" ")}`);
}
