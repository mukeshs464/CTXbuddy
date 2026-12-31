// packages/mcp-server/dist/safebuddy/site/rules.js
import { createHash } from "node:crypto";
import { projectFinding } from "../checks/check.js";
var head = (s, name) => String(s.headers[name] ?? ""), isPage = (s) => /html/i.test(s.type);
function readPolicy(value) {
  let out = /* @__PURE__ */ new Map();
  for (let part of value.split(";")) {
    let [name, ...sources] = part.trim().split(/\s+/);
    name && !out.has(name.toLowerCase()) && out.set(name.toLowerCase(), sources);
  }
  return out;
}
function policyOf(s) {
  let meta = /<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*\bcontent="([^"]*)"/i.exec(s.text)?.[1], value = head(s, "content-security-policy") || meta;
  return value ? readPolicy(value) : null;
}
var sourcesFor = (p, kind) => p.get(`${kind}-elem`) ?? p.get(kind) ?? p.get("default-src"), hasKey = (sources) => sources.some((x) => /^'(?:nonce-|sha\d+-|strict-dynamic)/i.test(x));
function weakPolicy(p) {
  let scripts = sourcesFor(p, "script-src");
  if (!scripts)
    return "does not say where scripts may come from";
  if (hasKey(scripts))
    return null;
  let open = scripts.find((x) => /^(?:'unsafe-inline'|\*|https?:|data:)$/i.test(x));
  return open ? `allows every script with ${open}` : null;
}
var YEAR = 31536e3, SERVER_VERSION = "Version of the server", FOR_DEVELOPMENT = /\b(?:WSGIServer|Werkzeug|SimpleHTTP|BaseHTTP)\b/i, HEADERS = [
  {
    name: "Content-Security-Policy",
    asvs: "3.4.3",
    severity: "low",
    pages: !0,
    wrong: (s) => {
      let p = policyOf(s);
      return p ? weakPolicy(p) : "is missing: nothing limits a script that gets into the page";
    }
  },
  {
    name: "Protection against framing",
    asvs: "3.4.6",
    severity: "medium",
    pages: !0,
    wrong: (s) => {
      let allowed = readPolicy(head(s, "content-security-policy")).get("frame-ancestors");
      return (allowed ? !allowed.includes("*") : /^\s*(?:deny|sameorigin)\s*$/i.test(head(s, "x-frame-options"))) ? null : "is missing: another website can show the page inside its own and make people click in it without knowing. Set frame-ancestors in the Content-Security-Policy";
    }
  },
  {
    name: "X-Content-Type-Options",
    asvs: "3.4.4",
    severity: "low",
    wrong: (s) => /nosniff/i.test(head(s, "x-content-type-options")) ? null : "is not nosniff: a browser may run an uploaded file as a script"
  },
  {
    name: "Strict-Transport-Security",
    asvs: "3.4.1",
    severity: "medium",
    https: !0,
    wrong: (s) => {
      let age = Number(/max-age="?(\d+)/i.exec(head(s, "strict-transport-security"))?.[1] ?? -1);
      return age >= YEAR ? null : age < 0 ? "is missing: a browser may still open the site without encryption" : `is only valid for ${Math.round(age / 86400)} days; a year is needed (max-age=${YEAR})`;
    }
  },
  {
    name: SERVER_VERSION,
    asvs: "13.4.6",
    severity: "low",
    wrong: (s) => {
      let told = ["server", "x-powered-by", "x-aspnet-version"].map((h) => [h, head(s, h)]).find(([, v]) => /\d+\.\d+/.test(v));
      return told ? `is told to everybody: "${told[0]}: ${told[1].slice(0, 60)}"` : null;
    }
  }
], HEADER_CHECK = "security-headers", THE_COPY = "app", count = (n) => `${n} answer${n === 1 ? "" : "s"}`, some = (all) => all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.join(", ");
function headerFindings(shown, where, https) {
  let good = shown.filter((s) => s.status >= 200 && s.status < 300);
  return HEADERS.map((rule) => {
    let add = (result, reason) => projectFinding({ check: HEADER_CHECK, asvs: rule.asvs, place: rule.name, cause: `${HEADER_CHECK}:${where}`, result, reason, ...result === "HOLE PROVEN" ? { severity: rule.severity } : {} });
    if (rule.https && !https)
      return add("NOT CHECKED", "the copy on this computer runs without HTTPS; check the real address with `safebuddy site <address>`");
    if (rule.name === SERVER_VERSION && where === THE_COPY && good.some((s) => FOR_DEVELOPMENT.test(head(s, "server"))))
      return add("NOT CHECKED", "the copy on this computer runs on a server for development; check the real address with `safebuddy site <address>`");
    let mine = good.filter((s) => !rule.pages || isPage(s));
    if (mine.length === 0)
      return add("DOESN'T APPLY", rule.pages ? "no web pages were seen, only data" : "no answer was seen");
    let bad = mine.flatMap((s) => {
      let why = rule.wrong(s);
      return why ? [{ s, why }] : [];
    });
    return bad.length === 0 ? add("SAFE", rule.name === SERVER_VERSION ? "is not told" : `as it should be on ${count(mine.length)}`) : add("HOLE PROVEN", `${bad[0].why}. Seen on ${bad.length} of ${count(mine.length)}: ${some([...new Set(bad.map((b) => b.s.address))])}`);
  });
}
function readCookie(line) {
  let [pair, ...attributes] = line.split(";").map((x) => x.trim()), at = pair.indexOf("="), has = (n) => attributes.some((a) => a.toLowerCase() === n), site = attributes.find((a) => /^samesite=/i.test(a));
  return { name: pair.slice(0, at), value: pair.slice(at + 1), httpOnly: has("httponly"), secure: has("secure"), sameSite: site ? site.slice(9).toLowerCase() : null };
}
var COOKIE_CHECK = "cookie-settings";
function cookieFindings(cookies, where, https) {
  let add = (place, f) => projectFinding({ check: COOKIE_CHECK, asvs: "3.3.4", place, cause: `${COOKIE_CHECK}:${where}`, ...f });
  return cookies.length === 0 ? [add("login cookie", { result: "DOESN'T APPLY", reason: "no cookie that logs somebody in was seen" })] : cookies.map((c) => {
    let wrong = [];
    c.httpOnly || wrong.push(["any script in the page can read it (no HttpOnly)", "medium"]), https && !c.secure && wrong.push(["it is also sent without encryption (no Secure)", "medium"]), c.sameSite === "none" ? wrong.push(["it is sent along when another website makes a request (SameSite=None)", "medium"]) : c.sameSite === null && wrong.push(["it does not say whether other websites' requests may use it (no SameSite)", "low"]);
    let place = `cookie ${c.name}`;
    return wrong.length > 0 ? add(place, { result: "HOLE PROVEN", severity: wrong.some(([, s]) => s === "medium") ? "medium" : "low", reason: wrong.map(([w]) => w).join("; ") }) : add(place, { result: "SAFE", reason: https ? "HttpOnly, Secure and SameSite are set" : "HttpOnly and SameSite are set. Whether it is Secure shows only on the real address" });
  });
}
function sourceAllows(source, url, own) {
  let s = source.toLowerCase();
  if (s === "'self'")
    return url.origin === own.origin;
  if (s === "*")
    return /^https?:$/.test(url.protocol);
  if (/^[a-z][a-z\d+.-]*:$/.test(s))
    return url.protocol === s;
  let m = /^(?:([a-z][a-z\d+.-]*):\/\/)?(\*\.)?([^/:]+)(?::(\d+|\*))?(\/.*)?$/.exec(s);
  if (!m)
    return !1;
  let [, scheme, any, host, port, path] = m;
  return scheme && `${scheme}:` !== url.protocol || (any ? !url.hostname.endsWith(`.${host}`) : url.hostname !== host) || port && port !== "*" && port !== (url.port || (url.protocol === "https:" ? "443" : "80")) ? !1 : !path || (path.endsWith("/") ? url.pathname.startsWith(path) : url.pathname === path);
}
function blockedByOwnPolicy(s, base) {
  let policy = isPage(s) ? policyOf(s) : null;
  if (!policy)
    return [];
  let own = new URL(s.address, base), out = /* @__PURE__ */ new Set(), loads = (kind, address, what) => {
    let sources = sourcesFor(policy, kind);
    if (!sources)
      return;
    let url;
    try {
      url = new URL(address, own);
    } catch {
      return;
    }
    sources.some((x) => sourceAllows(x, url, own)) || out.add(`${what} ${address.slice(0, 80)}`);
  }, inline = (kind, content, attributes, what) => {
    let sources = sourcesFor(policy, kind);
    if (!sources || sources.some((x) => /^'unsafe-inline'$/i.test(x)) && !hasKey(sources))
      return;
    let nonce = /\bnonce=["']?([^"'\s>]+)/i.exec(attributes)?.[1];
    nonce && sources.includes(`'nonce-${nonce}'`) || ["sha256", "sha384", "sha512"].some((h) => sources.includes(`'${h}-${createHash(h).update(content).digest("base64")}'`)) || out.add(what);
  };
  for (let [, attributes, content] of s.text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    let src = /\bsrc=["']?([^"'\s>]+)/i.exec(attributes)?.[1], nonce = /\bnonce=["']?([^"'\s>]+)/i.exec(attributes)?.[1];
    src ? (!nonce || !sourcesFor(policy, "script-src")?.includes(`'nonce-${nonce}'`)) && loads("script-src", src, "the script") : !/\btype=["']?(?:application\/(?:ld\+)?json|text\/template|importmap)/i.test(attributes) && content.trim() && inline("script-src", content, attributes, "a script written in the page");
  }
  /<[a-z][^>]*\son(?:click|submit|change|load|input)=/i.test(s.text) && inline("script-src", "", "", "a button or form with its script in the page (onclick, onsubmit, ...)");
  for (let [, attributes, content] of s.text.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi))
    inline("style-src", content, attributes, "a style written in the page");
  for (let [tag] of s.text.matchAll(/<link\b[^>]*>/gi))
    /rel=["']?stylesheet/i.test(tag) && loads("style-src", /\bhref=["']?([^"'\s>]+)/i.exec(tag)?.[1] ?? "", "the style sheet");
  for (let [, src] of s.text.matchAll(/<img\b[^>]*\bsrc=["']?([^"'\s>]+)/gi))
    loads("img-src", src, "the picture");
  return [...out];
}
export {
  COOKIE_CHECK,
  HEADER_CHECK,
  THE_COPY,
  blockedByOwnPolicy,
  cookieFindings,
  headerFindings,
  readCookie
};
