// packages/mcp-server/dist/safebuddy/config.js
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "../../../vendor/yaml.js";
import { readAppConfig } from "../appConfig.js";
import { normalizePage, pageMatches } from "../devbuddy.js";
var CONFIG_NAME = "safebuddy.yml", LEVELS = ["anyone", "user", "owner", "admin"], SIGNS = ["stripe", "github", "shopify", "razorpay", "standard"], isSection = (v) => typeof v == "object" && v !== null && !Array.isArray(v), KNOWN = ["app", "database", "setup", "env", "users", "login", "make", "access", "bodies", "pages", "libraries", "webhooks", "onGitHub"], LIVE_KEY = /\b(?:[sr]k_live_|rzp_live_|whsec_live|AKIA[0-9A-Z]{16}\b|ghp_\w{30}|xox[bp]-\d)/, LOCAL_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
function isLocalUrl(url) {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return !1;
  }
}
function fill(value, where) {
  return String(value).replace(/\$\{env:(\w+)\}/g, (_, name) => {
    let found = process.env[name];
    if (found === void 0)
      throw new Error(`${where} needs the environment variable ${name}, which is not set.`);
    return found;
  });
}
function readDatabase(raw) {
  let db = isSection(raw) ? raw : {};
  if (db.inMemory === !0)
    return { kind: "memory" };
  if (typeof db.file == "string") {
    let file = path.normalize(db.file);
    if (/^(?:[a-z]:|[\\/])/i.test(db.file) || db.file.split(/[\\/]/).includes(".."))
      throw new Error("database.file must be inside the project: SafeBuddy uses a new file in its own copy, never your database.");
    return { kind: "file", file };
  }
  if (typeof db.url == "string" && typeof db.variable == "string") {
    let url = fill(db.url, "database.url");
    if (!isLocalUrl(url))
      throw new Error("database.url must be a test database on this computer (localhost).");
    if (!/test|safebuddy/i.test(new URL(url).pathname))
      throw new Error('database.url: the database name must contain "test" or "safebuddy", so a real one is never used by mistake.');
    return { kind: "url", variable: db.variable, url };
  }
  throw new Error(`safebuddy.yml needs a test database, because attacks change data. Use one of:
  database: { file: shop.db }        a SQLite file, made new in SafeBuddy's copy by \`setup\`
  database: { inMemory: true }       the app keeps its data in memory
  database: { variable: DATABASE_URL, url: postgres://localhost/shop_test }`);
}
function strings(raw, where) {
  return isSection(raw) ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, fill(v, `${where}.${k}`)])) : {};
}
function readWebhooks(raw, env) {
  return (Array.isArray(raw) ? raw : []).filter(isSection).map((w) => {
    let request = normalizePage(String(w.request ?? "")), secret = env[String(w.secret)];
    if (!secret)
      throw new Error(`webhooks: \`secret\` of ${request} must be the name of a variable under \`env\`, which holds a made-up test secret.`);
    let s = w.sign, own = isSection(s) && typeof s.header == "string";
    if (!own && !SIGNS.includes(String(s)))
      throw new Error(`webhooks: \`sign\` of ${request} must be one of ${SIGNS.join(", ")}, or { header: X-My-Signature, before: "sha256=", encoding: hex }.`);
    if (typeof w.shows != "string")
      throw new Error(`webhooks: ${request} needs \`shows\`: a page where user A sees what a message did, for example "GET /api/orders".`);
    return {
      request,
      secret,
      sign: own ? { header: String(s.header), ...s.before === void 0 ? {} : { before: String(s.before) }, encoding: s.encoding === "base64" ? "base64" : "hex" } : s,
      body: w.body ?? {},
      shows: normalizePage(w.shows)
    };
  });
}
var list = (v) => Array.isArray(v) ? v.map(String) : typeof v == "string" ? [v] : [];
function readSafeConfig(repoPath, name = CONFIG_NAME) {
  let file = path.resolve(repoPath, name);
  if (!fs.existsSync(file))
    throw new Error(`${file} does not exist. SafeBuddy needs test users and a test database; see https://github.com/mukeshs464/CTXbuddy/blob/main/docs/SAFEBUDDY.md for an example.`);
  let root;
  try {
    let parsed = parse(fs.readFileSync(file, "utf-8"));
    root = isSection(parsed) ? parsed : {};
  } catch (e) {
    throw new Error(`${file} could not be read: ${e.message.split(`
`)[0]}`);
  }
  let unknown = Object.keys(root).filter((k) => !KNOWN.includes(k));
  if (unknown.length > 0)
    throw new Error(`${name}: unknown section ${unknown.join(", ")}. Known: ${KNOWN.join(", ")}.`);
  let app = readAppConfig(path.resolve(path.dirname(file), String(root.app ?? "devbuddy.yml")));
  if (!app.local)
    throw new Error("SafeBuddy only attacks an app it starts itself on this computer; devbuddy.yml points to another host.");
  if (!app.command && !app.jar)
    throw new Error(`${app.file} needs start.command, so SafeBuddy can start its own copy.`);
  let env = strings(root.env, "env");
  for (let [k, v] of Object.entries(env))
    if (LIVE_KEY.test(v))
      throw new Error(`env.${k} looks like a live key. SafeBuddy only runs with test keys.`);
  let rawUsers = isSection(root.users) ? root.users : {}, users = {};
  for (let [who, fields] of Object.entries(rawUsers)) {
    if (who !== "a" && who !== "b" && who !== "admin")
      throw new Error(`users: unknown user "${who}". Use a, b and admin.`);
    users[who] = strings(fields, `users.${who}`);
  }
  let login;
  if (isSection(root.login)) {
    let l = root.login;
    if (typeof l.request != "string")
      throw new Error('login.request is needed, for example "POST /api/login".');
    login = {
      request: normalizePage(l.request),
      body: strings(l.body, "login.body"),
      send: l.send === "form" ? "form" : "json",
      ...typeof l.page == "string" ? { page: l.page } : {},
      ...typeof l.token == "string" ? { token: l.token } : {}
    };
  }
  let access = Object.entries(isSection(root.access) ? root.access : {}).map(([page, level]) => {
    if (!LEVELS.includes(level))
      throw new Error(`access: "${page}" must be one of ${LEVELS.join(", ")}.`);
    return { page, level };
  }), make = (Array.isArray(root.make) ? root.make : []).filter(isSection).map((m) => ({ request: normalizePage(String(m.request)), body: m.body })), pages = isSection(root.pages) ? root.pages : {};
  return {
    file,
    app,
    database: readDatabase(root.database),
    ...typeof root.setup == "string" ? { setup: root.setup } : {},
    env,
    users,
    ...login ? { login } : {},
    make,
    webhooks: readWebhooks(root.webhooks, env),
    access,
    bodies: Object.fromEntries(Object.entries(isSection(root.bodies) ? root.bodies : {}).map(([p, b]) => [normalizePage(p), b])),
    only: list(pages.only),
    skip: list(pages.skip),
    libraries: root.libraries !== !1,
    onGitHub: root.onGitHub === !0
  };
}
function mayAskPublicList(repoPath, name = CONFIG_NAME) {
  try {
    return parse(fs.readFileSync(path.resolve(repoPath, name), "utf-8"))?.libraries !== !1;
  } catch (e) {
    return e.code === "ENOENT";
  }
}
function matchesPage(pattern, method, pagePath) {
  let p = pattern.trim(), bare = p.startsWith("/") ? p : p.startsWith("* ") ? p.slice(2) : null;
  return bare === null ? pageMatches(p, `${method} ${pagePath}`) : pageMatches(`${method} ${bare}`, `${method} ${pagePath}`);
}
function approvalKey(cfg) {
  let what = [cfg.app.command, cfg.app.build, cfg.app.jar, cfg.app.port, cfg.setup, cfg.database, cfg.env, cfg.app.testCommand];
  return createHash("sha256").update(JSON.stringify(what)).digest("hex").slice(0, 16);
}
export {
  CONFIG_NAME,
  LEVELS,
  approvalKey,
  isLocalUrl,
  matchesPage,
  mayAskPublicList,
  readSafeConfig
};
