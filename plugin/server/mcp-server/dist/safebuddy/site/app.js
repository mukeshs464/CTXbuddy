// packages/mcp-server/dist/safebuddy/site/app.js
import fs from "node:fs";
import path from "node:path";
import { worked } from "../answers.js";
import { projectFinding, proofOf } from "../checks/check.js";
import { logIn } from "../client.js";
import { filesIn, readText } from "../code/keys.js";
import { hidePrivate } from "../hide.js";
import { atOnce } from "../pool.js";
import { blockedByOwnPolicy, cookieFindings, headerFindings, readCookie, THE_COPY } from "./rules.js";
var SETTINGS_CHECKS = ["security-headers", "cookie-settings", "cross-site-reading", "exposed-files", "secrets-in-logs"], isSettingsCause = (cause) => SETTINGS_CHECKS.includes(cause.split(":")[0]), FOREIGN = "https://safebuddy-check.example", MAX_PAGES = 25, MAX_PARTS = 40, LONG = 12, whole = (check, asvs, place, f) => projectFinding({ check, asvs, place, cause: `${check}:app`, ...f });
function shownBy(world) {
  return [...world.allSeen()].map(({ path: address, answer }) => ({ address, ...answer }));
}
async function brokenPages(world) {
  let base = `http://127.0.0.1:${world.app.port}`, out = /* @__PURE__ */ new Map(), kindOf = (address) => world.rows.find((r) => r.page.method === "GET" && new RegExp(`^${r.page.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:\w+/g, "[^/]+")}$`).test(address.split("?")[0]))?.page.path ?? address, parts = /* @__PURE__ */ new Map();
  for (let s of shownBy(world))
    if (!(s.status !== 200 || !/html/i.test(s.type))) {
      for (let what of blockedByOwnPolicy(s, base))
        out.set(`${kindOf(s.address)} blocks ${what}`, `${s.address}: the page's own Content-Security-Policy blocks ${what}`);
      for (let [, src, href] of s.text.matchAll(/<(?:script|img)\b[^>]*\bsrc=["']?([^"'\s>]+)|<link\b[^>]*\bhref=["']?([^"'\s>]+)/gi)) {
        let page = new URL(s.address, base).href, url = URL.canParse(src ?? href, page) ? new URL(src ?? href, page) : null;
        url?.origin === base && !parts.has(url.pathname) && parts.set(url.pathname, s.address);
      }
    }
  return await atOnce([...parts].sort(([a], [b]) => a < b ? -1 : 1).slice(0, MAX_PARTS), async ([part, page]) => {
    (await world.get("nobody").send("GET", decodeURI(part))).status >= 400 && out.set(`needs ${part}`, `${page} needs ${part}, which is not given out`);
  }), out;
}
async function crossSite(world) {
  let say = (f) => whole("cross-site-reading", "3.4.2", "private answers", f), who = ["a", "b", "admin"].find((w) => world.has(w));
  if (!who)
    return say({ result: "NOT CHECKED", reason: "nobody can log in, so there is no private answer" });
  let visitor = world.get(who);
  if (visitor.token !== void 0)
    return say({ result: "DOESN'T APPLY", reason: "the login is a token, which a browser does not send along for other websites" });
  let pages = world.rows.filter((r) => r.page.method === "GET" && r.level !== "anyone").map((r) => r.page.path).filter((p) => {
    let seen = world.seen(who, p);
    return seen !== void 0 && worked(seen);
  }).slice(0, MAX_PAGES);
  if (pages.length === 0)
    return say({ result: "NOT CHECKED", reason: "no page was found that needs a login and opens without a parameter" });
  let readable = async (page, origin) => {
    let answer = await visitor.send("GET", page, { headers: { Origin: origin } });
    return answer.headers["access-control-allow-origin"] === origin && answer.headers["access-control-allow-credentials"] === "true" && worked(answer) ? { page, origin, answer } : null;
  }, named = /* @__PURE__ */ new Set();
  for (let f of (await filesIn(world.app.dir)).filter((x) => /\.(?:[cm]?[jt]sx?|py|json|ya?ml|toml|env)$/.test(x)))
    for (let [origin] of (readText(world.app.dir, f) ?? "").matchAll(/https?:\/\/[\w-]+(?:\.[\w-]+)+(?=["'`,\s/:]|$)/g))
      named.add(origin);
  let trusted = (await atOnce([...named].slice(0, 60), (origin) => readable(pages[0], origin))).flatMap((r) => r ?? []).map((r) => new URL(r.origin).hostname), lookalikes = trusted.flatMap((host) => [`https://${host}.safebuddy-check.example`, `https://safebuddy-check${host}`]), tries = [...pages.flatMap((p) => [FOREIGN, "null"].map((o) => [p, o])), ...lookalikes.map((o) => [pages[0], o])], open = (await atOnce(tries, ([p, o]) => readable(p, o))).flatMap((r) => r ?? []);
  if (open.length === 0)
    return say({ result: "SAFE", reason: `${pages.length} private pages were asked for in the name of another website, and none may be read there${trusted.length ? `. Allowed on purpose: ${trusted.join(", ")}` : ""}` });
  let [first] = open, strict = (visitor.welcome?.headers["set-cookie"] ?? []).map(readCookie).some((c) => /^(?:lax|strict)$/.test(c.sameSite ?? "")), found = [...new Set(open.map((o) => o.page))];
  return say({
    result: "HOLE PROVEN",
    severity: strict ? "medium" : "high",
    reason: `a page on ${first.origin === "null" ? 'any website (sent as "null")' : first.origin} may read what a logged-in visitor sees on ${found.slice(0, 3).join(", ")}${found.length > 3 ? ` and ${found.length - 3} more` : ""}${strict ? ". Only the cookie's SameSite setting still stops most browsers" : ""}`,
    proof: {
      ...proofOf(who, `GET ${first.page} with Origin: ${first.origin}`, first.answer),
      answer: `Access-Control-Allow-Origin: ${first.origin}, Access-Control-Allow-Credentials: true`
    }
  });
}
var GIVEN_OUT = /^(?:robots\.txt|index\.html?|manifest\.json|favicon.*|sw\.js|.*\.(?:html?|css|svg|png|jpe?g|ico|webp|md))$/i;
async function exposedFiles(world) {
  let { dir } = world.app, { database } = world.cfg, files = [...(await filesIn(dir)).filter((f) => !f.includes("/") && !GIVEN_OUT.test(f)).slice(0, MAX_PAGES), ...database.kind === "file" ? [database.file.replace(/\\/g, "/")] : [], ".git"], nobody = world.get("nobody"), open = (await atOnce(files, async (f) => {
    let full = path.join(dir, f);
    if (!fs.statSync(full, { throwIfNoEntry: !1 })?.isFile())
      return null;
    let answer = await nobody.send("GET", `/${f}`), start = fs.readFileSync(full).subarray(0, 2e3).toString("utf-8").trim().slice(0, 500);
    return answer.status === 200 && start.length > 10 && answer.text.trim().startsWith(start) ? f : null;
  })).flatMap((f) => f ?? []), say = (f) => whole("exposed-files", "13.4.1", "the project's own files", f);
  return open.length === 0 ? say({ result: "SAFE", reason: `${files.length} files of the project were asked for, and none was given out` }) : say({ result: "HOLE PROVEN", severity: "high", reason: `everybody can download ${open.slice(0, 5).join(", ")}${open.length > 5 ? ` and ${open.length - 5} more` : ""} from the app` });
}
function logFiles(dir) {
  let out = /* @__PURE__ */ new Map();
  for (let f of fs.readdirSync(dir, { recursive: !0, encoding: "utf-8" }))
    /\.log$/i.test(f) && !/node_modules|[\\/]\.git[\\/]/.test(f) && out.set(f, fs.statSync(path.join(dir, f), { throwIfNoEntry: !1 })?.size ?? 0);
  return out;
}
async function logs(world) {
  let say = (f) => whole("secrets-in-logs", "16.2.5", "the app's output", f), { login, users } = world.cfg;
  if (!login || !users.a)
    return say({ result: "NOT CHECKED", reason: "nobody can log in" });
  let secretField = (k) => /pass|pwd|secret|pin|token/i.test(k), field = Object.keys(users.a).find(secretField), { dir, port } = world.app, before = logFiles(dir), heard = world.app.listen(), secrets = [], add = (what, value) => value && value.length >= LONG && secrets.push([what, value]), visitor = await logIn("a", port, login, users.a);
  field && add("a password", users.a[field]), add("the token of a login", visitor.token);
  for (let [name, value] of visitor.cookies)
    /csrf|xsrf/i.test(name) || add("the cookie of a login", value);
  let page = world.rows.find((r) => r.page.method === "GET" && r.level !== "anyone" && world.seen("a", r.page.path));
  if (page && await visitor.send("GET", page.page.path), field) {
    let wrong = `${world.marker()}-wrong`;
    await logIn("a", port, login, { ...users.a, [field]: wrong }).catch(() => {
    }), add("a password that was typed wrong", wrong);
  }
  await new Promise((r) => setTimeout(r, 400));
  let texts = [["the app's output", heard()]];
  for (let [f, size] of logFiles(dir)) {
    let start = before.get(f) ?? 0;
    size > start && texts.push([f.replace(/\\/g, "/"), fs.readFileSync(path.join(dir, f)).subarray(start, start + 2e6).toString("utf-8")]);
  }
  if (secrets.length === 0)
    return say({ result: "NOT CHECKED", reason: `the test user's password has fewer than ${LONG} characters, so finding it in a log would prove nothing` });
  for (let [where, all] of texts)
    for (let [what, value] of secrets) {
      let line = all.split(/\r?\n/).find((l) => l.includes(value) || l.includes(encodeURIComponent(value)));
      if (line === void 0)
        continue;
      let shown = secrets.reduce((l, [, v]) => l.replaceAll(v, "<hidden>").replaceAll(encodeURIComponent(v), "<hidden>"), line);
      return say({ result: "HOLE PROVEN", severity: "medium", reason: `${what} is written to ${where}: ${hidePrivate(shown, 160)}` });
    }
  return say({ result: "SAFE", reason: `after a right and a wrong login, neither password nor session is in ${texts.map(([w]) => w).join(", ")}` });
}
async function settingsFindings(world, only) {
  let wanted = (check) => only === void 0 || only.startsWith(`${check}:`), cookies = ["a", "admin"].flatMap((w) => world.has(w) ? world.get(w).welcome?.headers["set-cookie"] ?? [] : []).map(readCookie), session = [...new Map(cookies.filter((c) => c.value && !/csrf|xsrf|lang|theme|message/i.test(c.name)).map((c) => [c.name, c])).values()], failed = (check, place) => (e) => whole(check, "", place, { result: "NOT CHECKED", reason: e.message });
  return [
    ...wanted("security-headers") ? headerFindings(shownBy(world), THE_COPY, !1) : [],
    ...wanted("cookie-settings") ? cookieFindings(session, "app", !1) : [],
    ...wanted("cross-site-reading") ? [await crossSite(world).catch(failed("cross-site-reading", "private answers"))] : [],
    ...wanted("exposed-files") ? [await exposedFiles(world).catch(failed("exposed-files", "the project's own files"))] : [],
    ...wanted("secrets-in-logs") ? [await logs(world).catch(failed("secrets-in-logs", "the app's output"))] : []
  ];
}
export {
  FOREIGN,
  SETTINGS_CHECKS,
  brokenPages,
  isSettingsCause,
  settingsFindings
};
