// packages/mcp-server/dist/dashboard.js
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLI_PATH } from "./devbuddy.js";
import { portFree } from "./doctor.js";
import { IS_PLUGIN } from "./rules.js";
import { storeDir } from "./store.js";
var FIRST_PORT = 4100, SERVER = path.resolve(path.dirname(CLI_PATH), "..", "..");
function openBrowser(url) {
  let [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  spawn(cmd, args, { stdio: "ignore", detached: !0 }).on("error", () => {
  }).unref();
}
async function runDashboard(repo, open = !0) {
  let root = path.resolve(path.dirname(CLI_PATH), "..", "..", ".."), webApp = path.join(root, "apps", "web"), webDir = IS_PLUGIN ? path.join(SERVER, "web") : path.join(webApp, "dist"), server = IS_PLUGIN ? path.join(SERVER, "router", "dist", "cli.js") : path.join(root, "packages", "router", "dist", "cli.js"), npm = (args, cwd) => {
    if (spawnSync(`npm ${args}`, { cwd, stdio: "inherit", shell: !0 }).status !== 0)
      throw new Error(`npm ${args} failed in ${cwd}`);
  };
  fs.existsSync(server) || npm("run build", root), fs.existsSync(path.join(webDir, "index.html")) || (fs.existsSync(path.join(webApp, "node_modules")) || npm("install", webApp), npm("run build", webApp));
  let port = FIRST_PORT;
  for (; !await portFree(port); )
    if (++port > FIRST_PORT + 20)
      throw new Error(`No free port from ${FIRST_PORT} to ${port}`);
  let url = `http://127.0.0.1:${port}/#project`;
  IS_PLUGIN && fs.mkdirSync(storeDir(), { recursive: !0 });
  let child = spawn(process.execPath, [server], {
    cwd: IS_PLUGIN ? storeDir() : root,
    stdio: ["ignore", "ignore", "inherit"],
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", CTX_COMPILE_REPO: path.resolve(repo), CTX_WEB_DIR: webDir }
  }), ended = new Promise((resolve) => child.on("exit", (code) => resolve(code ?? 0)));
  process.on("exit", () => child.kill());
  for (let signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => child.kill(signal));
  let until = Date.now() + 3e4;
  for (; child.exitCode === null && Date.now() < until; ) {
    if (await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => !1))
      return console.log(`Dashboard for ${path.resolve(repo)}: ${url}
Press Ctrl+C to stop it.`), open && openBrowser(url), ended;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw child.kill(), new Error("The dashboard server did not start");
}
export {
  runDashboard
};
