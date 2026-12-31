// packages/mcp-server/dist/appConfig.js
import fs from "node:fs";
import path from "node:path";
import { parse, parseDocument } from "../../vendor/yaml.js";
import { cliCommand, normalizePage } from "./devbuddy.js";
var section = (v) => typeof v == "object" && v !== null && !Array.isArray(v) ? v : {}, str = (v) => (typeof v == "string" || typeof v == "number") && String(v).trim() ? String(v).trim() : void 0;
function readAppConfig(file) {
  let root;
  try {
    root = section(parse(fs.readFileSync(file, "utf-8")));
  } catch (e) {
    let missing = e.code === "ENOENT";
    throw new Error(missing ? `${file} does not exist. Create it with \`${cliCommand("setup <project folder>")}\`.` : `${file} could not be read: ${e.message.split(`
`)[0]}`);
  }
  let dir = path.dirname(path.resolve(file)), [target, start, ready, load] = ["target", "start", "ready", "load"].map((k) => section(root[k])), port = Number(target.port ?? 8080), bodies = {};
  for (let [page, body] of Object.entries(section(section(root.pages).bodies)))
    typeof body == "string" && (bodies[normalizePage(page)] = path.resolve(dir, body));
  let samples = {};
  for (let [name, value] of Object.entries(section(section(root.pages).samples))) {
    let v = str(value);
    v && (samples[name] = v);
  }
  return {
    file: path.resolve(file),
    local: (str(target.mode) ?? "local") === "local",
    appDir: path.resolve(dir, str(target.appDir) ?? "."),
    port,
    baseUrl: `http://localhost:${port}`,
    command: str(start.command),
    build: str(start.build),
    jar: str(start.jar),
    javaArgs: str(start.javaArgs) ?? "",
    appArgs: str(start.appArgs) ?? "",
    passEnv: Array.isArray(start.passEnv) ? start.passEnv.map(String) : [],
    healthPath: str(ready.healthUrl) ?? "/",
    logLine: str(ready.logLine),
    readyTimeoutSeconds: Number(ready.timeoutSeconds ?? 180),
    testCommand: str(section(root.test).command),
    targetP95Ms: load.targetP95Ms === void 0 ? void 0 : Number(load.targetP95Ms),
    bodies,
    samples
  };
}
function sampleAddress(cfg, page) {
  let missing = !1, address = page.slice(page.indexOf(" ") + 1).replace(/\{(\w+)[^}]*\}/g, (_, name) => {
    let value = cfg.samples[`${page} ${name}`] ?? cfg.samples[name];
    return value === void 0 && (missing = !0), encodeURIComponent(value ?? "");
  });
  return missing ? null : address;
}
function configForRun(file, cliPath, users) {
  let cfg = readAppConfig(file), doc = parseDocument(fs.readFileSync(file, "utf-8"));
  cfg.local && doc.setIn(["target", "appDir"], cfg.appDir), cfg.local && cfg.command && doc.setIn(["start", "command"], appCommand(cliPath, "start-app", cfg.file)), users !== void 0 && doc.setIn(["load", "targetUsers"], users);
  let bodies = section(section(doc.toJS()).pages).bodies;
  for (let page of Object.keys(section(bodies))) {
    let body = cfg.bodies[normalizePage(page)];
    body && doc.setIn(["pages", "bodies", page], body);
  }
  return doc.toString();
}
function appCommand(cliPath, verb, configFile, dir) {
  let q = (p) => `"${p.replace(/\\/g, "/")}"`;
  return `node ${q(cliPath)} ${verb} --config ${q(configFile)}${dir ? ` --dir ${q(dir)}` : ""}`;
}
export {
  appCommand,
  configForRun,
  readAppConfig,
  sampleAddress
};
