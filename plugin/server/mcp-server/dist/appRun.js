// packages/mcp-server/dist/appRun.js
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
var HIDDEN = /KEY|SECRET|TOKEN|PASSWORD/i;
function appEnv(cfg, env = process.env) {
  let out = {};
  for (let [k, v] of Object.entries(env))
    (!HIDDEN.test(k) || cfg.passEnv.includes(k)) && (out[k] = v);
  let venv = [".venv", "venv"].map((d) => path.join(cfg.appDir, d, process.platform === "win32" ? "Scripts" : "bin")).find((d) => fs.existsSync(d));
  if (venv) {
    let name = Object.keys(out).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
    out[name] = `${venv}${path.delimiter}${out[name] ?? ""}`;
  }
  return out;
}
function installCommand(dir) {
  let has = (f) => fs.existsSync(path.join(dir, f));
  if (!has("package.json") || has("node_modules"))
    return null;
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf-8"));
  } catch {
    return null;
  }
  let count = (k) => Object.keys(pkg[k] ?? {}).length;
  return count("dependencies") + count("devDependencies") === 0 ? null : has("pnpm-lock.yaml") ? "pnpm install --frozen-lockfile --prefer-offline" : has("yarn.lock") ? "yarn install --frozen-lockfile" : has("package-lock.json") || has("npm-shrinkwrap.json") ? "npm ci --prefer-offline --no-audit --no-fund" : "npm install --no-package-lock --prefer-offline --no-audit --no-fund";
}
function ensurePackages(dir, env) {
  let command = installCommand(dir);
  return command ? (console.error(`[ctx-compile] ${command}`), spawnSync(command, { cwd: dir, env, shell: !0, stdio: ["ignore", 2, 2], windowsHide: !0 }).status ?? 1) : 0;
}
function findJar(dir, pattern) {
  let full = path.resolve(dir, pattern);
  if (!pattern.includes("*"))
    return full;
  let name = new RegExp(`^${path.basename(full).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`), folder = path.dirname(full), found = (fs.existsSync(folder) ? fs.readdirSync(folder) : []).filter((f) => name.test(f) && !f.endsWith("-plain.jar")).map((f) => path.join(folder, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  if (!found[0])
    throw new Error(`no jar matches ${pattern} in ${dir}`);
  return found[0];
}
function localScript(command, cwd, win = process.platform === "win32") {
  if (!win)
    return command;
  let [first] = command.split(" ", 1), name = first.replace(/^\.[\\/]/, ""), found = [name, `${name}.cmd`, `${name}.bat`].find((f) => /\.(?:cmd|bat)$/i.test(f) && fs.existsSync(path.join(cwd, f)));
  return found ? `.\\${found}${command.slice(first.length)}` : command;
}
function runToEnd(command, cwd, env) {
  return new Promise((resolve) => {
    let child = spawn(localScript(command, cwd), { cwd, env, shell: !0, stdio: "inherit", windowsHide: !0 });
    child.on("error", () => resolve(127)), child.on("close", (code) => resolve(code ?? 1));
  });
}
async function runApp(verb, cfg, dir) {
  let env = appEnv(cfg);
  fs.existsSync(path.join(cfg.appDir, ".env")) && !fs.existsSync(path.join(dir, ".env")) && console.error("[ctx-compile] this copy has no .env file (it is not in git); the app must start without it");
  let installed = ensurePackages(dir, env);
  if (installed !== 0)
    return installed;
  if (verb === "test-app") {
    if (!cfg.testCommand)
      throw new Error(`${cfg.file} has no test.command`);
    return runToEnd(cfg.testCommand, dir, env);
  }
  if (cfg.command)
    return runToEnd(cfg.command, dir, env);
  if (!cfg.jar)
    throw new Error(`${cfg.file} has no start.command and no start.jar`);
  if (cfg.build) {
    let built = await runToEnd(cfg.build, dir, env);
    if (built !== 0)
      return built;
  }
  return runToEnd(`java ${cfg.javaArgs} -jar "${findJar(dir, cfg.jar)}" ${cfg.appArgs}`, dir, env);
}
async function stopTree(child, maxWaitMs = 5e3) {
  if (child.pid === void 0 || child.exitCode !== null)
    return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: !0, stdio: "ignore" });
    return;
  }
  let group = -child.pid, signal = (name) => {
    try {
      return process.kill(group, name);
    } catch {
      return !1;
    }
  };
  signal("SIGTERM");
  let until = Date.now() + maxWaitMs;
  for (; signal(0); ) {
    if (Date.now() > until) {
      signal("SIGKILL");
      return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}
export {
  appEnv,
  findJar,
  installCommand,
  localScript,
  runApp,
  stopTree
};
