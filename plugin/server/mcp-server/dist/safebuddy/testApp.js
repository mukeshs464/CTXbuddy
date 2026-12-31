// packages/mcp-server/dist/safebuddy/testApp.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { appEnv, installCommand, localScript } from "../appRun.js";
import { traceable } from "../traceRun.js";
import { runCommand, startSession } from "./appSession.js";
import { hideValues } from "./hide.js";
import { secretsOf } from "./shown.js";
var HERE = path.dirname(fileURLToPath(import.meta.url)), NODE_GUARD = pathToFileURL(path.join(HERE, "netGuard.js")).href, PYTHON_GUARD_DIR = path.join(HERE, "..", "..", "python-guard"), PASSED = /^(?:PATH|PATHEXT|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|TMPDIR|HOME|HOMEDRIVE|HOMEPATH|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES.*|PROGRAMDATA|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS|LANG|LC_.*|SHELL|USER|USERNAME)$/i, PACKAGE_MANAGER = /[\\/](?:npm|npx|yarn|pnpm|corepack)[^\\/]*(?:[\\/]|$)/i;
async function tablesOf(file) {
  try {
    let { DatabaseSync } = await import("node:sqlite"), db = new DatabaseSync(file, { readOnly: !0 });
    try {
      return JSON.stringify(db.prepare("SELECT type, name, sql FROM sqlite_master ORDER BY type, name").all());
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}
var DoesNotRun = class extends Error {
}, TestApp = class _TestApp {
  cfg;
  dir;
  say;
  runs;
  stop;
  /** The app runs on data that another version was filled with. */
  sharesData = !1;
  /** What the app itself printed. */
  output = "";
  constructor(cfg, dir, say, runs = !0) {
    this.cfg = cfg, this.dir = dir, this.say = say, this.runs = runs;
  }
  get port() {
    return this.cfg.app.port;
  }
  /** `data`: a filled test database of another version, used instead of this one's own when the tables are the same. */
  static async open(cfg, dir, say, data) {
    if (!traceable(cfg.app))
      throw new Error("SafeBuddy can only cut off Node and Python apps from the network, so it does not attack other apps yet.");
    let app = new _TestApp(cfg, dir, say), install = installCommand(dir);
    if (install && (say(`Installing the copy's packages: ${install}`), await runCommand(install, dir, app.baseEnv(), app.collect) !== 0))
      throw new DoesNotRun(`${install} failed:
${app.tail()}`);
    return await app.start(data), app;
  }
  /** What it printed since `listen`. */
  heard = "";
  /** From now on; the function it returns gives everything printed until then. */
  listen() {
    return this.heard = "", () => this.heard;
  }
  collect = (text) => {
    this.heard = (this.heard + text).slice(-2e6), this.output = (this.output + text).slice(-5e5);
  };
  /** What the app prints goes into reports and comments. */
  hide(text) {
    return hideValues(text, secretsOf(this.cfg).map(([, v]) => v));
  }
  tail(lines = 12) {
    let all = this.output.trim().replaceAll(this.dir + path.sep, "").split(/\r?\n/);
    return this.hide(all.filter((l) => !/^\s+at .*(?:node:|node_modules)/.test(l)).slice(-lines).join(`
`));
  }
  baseEnv() {
    return Object.fromEntries(Object.entries(appEnv(this.cfg.app)).filter(([k]) => PASSED.test(k)));
  }
  /** For a look at the code only: nothing is started and no file is written, so it may be the user's own folder. */
  static readOnly(cfg, dir) {
    return new _TestApp(cfg, dir, () => {
    }, !1);
  }
  get guardFile() {
    return path.join(path.dirname(this.dir), "safebuddy-guard.txt");
  }
  /** The app's environment: cut off from the network, with the test database. */
  env() {
    let { database, env, app } = this.cfg, own = Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v.replaceAll("{copy}", this.dir)]));
    database.kind === "url" && (own[database.variable] = database.url);
    let ports = [app.port, ...database.kind === "url" ? [Number(new URL(database.url).port) || (/^m/.test(database.url) ? 3306 : 5432)] : []];
    return {
      ...this.baseEnv(),
      PORT: String(app.port),
      ...own,
      SAFEBUDDY_PORTS: ports.join(","),
      SAFEBUDDY_GUARD_FILE: this.runs ? this.guardFile : "",
      PYTHONDONTWRITEBYTECODE: "1",
      PYTHONIOENCODING: "utf-8",
      PYTHONPATH: [PYTHON_GUARD_DIR, own.PYTHONPATH].filter(Boolean).join(path.delimiter),
      NODE_OPTIONS: `${own.NODE_OPTIONS ?? ""} --import=${NODE_GUARD}`.trim()
    };
  }
  /** The test database's own files, to see that the app really uses it. */
  databaseStamp() {
    let { database } = this.cfg;
    if (database.kind !== "file")
      return null;
    let file = path.join(this.dir, database.file);
    return [file, `${file}-wal`, `${file}-journal`].map((f) => fs.statSync(f, { throwIfNoEntry: !1 })).map((s) => s ? `${s.size}:${s.mtimeMs}` : "").join("|");
  }
  /** The database as `setup` left it: putting it back is much faster than filling it again. */
  get filled() {
    return path.join(path.dirname(this.dir), "safebuddy-filled.db");
  }
  async start(data) {
    let { app, setup, database } = this.cfg, file = database.kind === "file" ? path.join(this.dir, database.file) : null;
    if (file && fs.existsSync(this.filled)) {
      for (let f of [file, `${file}-wal`, `${file}-shm`, `${file}-journal`])
        fs.rmSync(f, { force: !0, maxRetries: 10, retryDelay: 100 });
      fs.copyFileSync(this.filled, file);
    } else if (setup) {
      if (await runCommand(localScript(setup, this.dir), this.dir, this.env(), this.collect) !== 0)
        throw new DoesNotRun(`setup failed (${setup}):
${this.tail()}`);
      if (file && fs.existsSync(file)) {
        let tables = data ? await tablesOf(file) : null;
        this.sharesData = data !== void 0 && tables !== null && tables === await tablesOf(data), this.sharesData && fs.copyFileSync(data, file), fs.copyFileSync(file, this.filled);
      }
    }
    fs.rmSync(this.guardFile, { force: !0 });
    try {
      this.stop = await startSession({
        command: localScript(app.command ?? "", this.dir),
        cwd: this.dir,
        env: this.env(),
        health: `http://127.0.0.1:${app.port}${app.healthPath}`,
        readyTimeoutSeconds: app.readyTimeoutSeconds,
        onOutput: this.collect
      });
    } catch (e) {
      throw new DoesNotRun(`${e.message}. Last output:
${this.tail()}`);
    }
    if (!(fs.existsSync(this.guardFile) ? fs.readFileSync(this.guardFile, "utf-8").split(`
`).some((l) => l && !PACKAGE_MANAGER.test(l)) : !1))
      throw await this.close(), new Error("The network guard did not load in the app, so it could have reached real services. No attack was sent.");
    if (file && !fs.existsSync(file))
      throw await this.close(), new Error("The app did not create its test database in the copy, so it may use another database. No attack was sent.");
  }
  /** A clean start: new test data, nobody logged in. */
  async reset() {
    await this.close(), await this.start();
  }
  async close() {
    await this.stop?.(), this.stop = void 0;
  }
  /** The project's own tests, cut off from the network like the app. */
  async test() {
    let command = this.cfg.app.testCommand;
    if (!command)
      return null;
    this.say(`Running the project's tests: ${command}`);
    let out = "";
    return { passed: await runCommand(localScript(command, this.dir), this.dir, this.env(), (t) => out = (out + t).slice(-2e4)) === 0, tail: this.hide(out.trim().split(/\r?\n/).slice(-15).join(`
`)) };
  }
};
export {
  DoesNotRun,
  TestApp
};
