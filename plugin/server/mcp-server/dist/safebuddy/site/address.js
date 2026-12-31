// packages/mcp-server/dist/safebuddy/site/address.js
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { storeDir } from "../../store.js";
import { projectFinding } from "../checks/check.js";
import { keysIn } from "../code/keys.js";
import { askOsv, keyOf, worst } from "../code/libraries.js";
import { FOREIGN } from "./app.js";
import { detailsIn, leaksIn } from "../shown.js";
import { cookieFindings, headerFindings, readCookie } from "./rules.js";
import { isThisComputer, visit } from "./visit.js";
var PROOF_PATH = "/.well-known/safebuddy-verify.txt", LIMITS = { anybody: { pages: 5, scripts: 8 }, owner: { pages: 30, scripts: 30 } }, PAUSE_MS = 150, TIME_MS = 4e4;
function ownerCode(host) {
  let file = path.join(storeDir(), "safebuddy-hosts.json"), codes = {};
  try {
    codes = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
  }
  return typeof codes[host] != "string" && (codes[host] = `safebuddy-${randomBytes(16).toString("hex")}`, fs.mkdirSync(path.dirname(file), { recursive: !0 }), fs.writeFileSync(file, `${JSON.stringify(codes, null, 2)}
`, { mode: 384 })), { code: codes[host], where: `https://${host}${PROOF_PATH}` };
}
function readAddress(raw) {
  let url;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(raw) ? raw : `${/^(?:localhost|127\.)/i.test(raw) ? "http" : "https"}://${raw}`);
  } catch {
    throw new Error(`"${raw}" is not a website address.`);
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password)
    throw new Error("Give a normal website address, like https://example.com, without a name or password in it.");
  return url.hash = "", url;
}
var site = (url) => url.hostname.replace(/^www\./, "");
async function open(address) {
  let last = await visit(address);
  for (let i = 0; i < 5 && last.status >= 300 && last.status < 400 && last.headers.location; i++) {
    let next = new URL(last.headers.location, last.address);
    if (site(next) !== site(new URL(address)))
      return { last, leaves: next.origin };
    last = await visit(next.href);
  }
  return { last };
}
function linked(page, pattern) {
  let out = [];
  for (let [, link] of page.text.matchAll(pattern))
    try {
      let url = new URL(link.replaceAll("&amp;", "&"), page.address);
      url.hash = "", out.push(url.href);
    } catch {
    }
  return out;
}
var LEAVE_ALONE = /log-?(?:out|off)|sign-?out|delete|remove|unsubscribe|cancel|confirm|add-to|\.(?:pdf|zip|png|jpe?g|gif|svg|webp|mp4|css|ico|xml|exe|dmg)(?:$|\?)/i;
function visibleLibraries(scripts, opened) {
  let out = /* @__PURE__ */ new Map(), add = (name, version) => {
    let l = { ecosystem: "npm", name: name.toLowerCase().replace(/\.js$/, ""), version, dev: !1, neededBy: [] };
    out.set(keyOf(l), l);
  };
  for (let address of scripts) {
    let at = decodeURIComponent(address), m = /\/(@[\w.-]+\/[\w.-]+|[\w.-]+)@(\d+\.\d+\.\d+)/.exec(at) ?? /\/libs\/([\w.-]+)\/(\d+\.\d+\.\d+)\//.exec(at) ?? /\/([a-z][a-z.-]*?)[-.](\d+\.\d+\.\d+)(?:\.slim)?(?:\.min)?\.js/i.exec(at);
    m && add(m[1], m[2]);
  }
  for (let s of opened) {
    let m = /^\s*\/\*!?[\s*]*(?:@license\s+)?(jQuery|Bootstrap|Vue\.js|AngularJS|Lodash|Handlebars|Moment\.js|DOMPurify|React)(?: JavaScript Library)?\s+v?(\d+\.\d+\.\d+)/i.exec(s.text.slice(0, 400));
    m && add({ "vue.js": "vue", angularjs: "angular", "moment.js": "moment" }[m[1].toLowerCase()] ?? m[1], m[2]);
  }
  return [...out.values()];
}
async function checkAddress(raw, o = {}) {
  let url = readAddress(raw), here = isThisComputer(url.hostname), say = o.say ?? (() => {
  }), findings = [], notes = [], visited = 0, until = Date.now() + TIME_MS, add = (check, asvs, place, f) => findings.push(projectFinding({ check, asvs, place, cause: `${check}:${url.host}`, ...f })), look = async (address) => (visited++ > 0 && !here && await new Promise((r) => setTimeout(r, PAUSE_MS)), open(address)), start;
  try {
    let { last, leaves } = await look(url.href);
    if (leaves)
      throw new Error(`The address leads to another website, ${leaves}. Check that one if it is yours.`);
    start = last;
  } catch (e) {
    let code = e.code ?? "";
    if (!/CERT|SELF_SIGNED|UNABLE_TO|ERR_TLS|ERR_SSL/.test(code))
      throw e;
    return add("encryption", "12.2.2", "certificate", { result: "HOLE PROVEN", severity: "high", reason: `browsers do not accept the site's certificate (${code}): visitors see a warning, and somebody in between could read along` }), { address: url.href, owner: !1, visited, findings, notes: ["Nothing else was looked at, because the connection is not safe."] };
  }
  let base = new URL(start.address), encrypted = base.protocol === "https:";
  if (here)
    add("encryption", "12.2.1", "encryption", { result: "DOESN'T APPLY", reason: "the site runs on this computer" });
  else if (!encrypted)
    add("encryption", "12.2.1", "encryption", { result: "HOLE PROVEN", severity: "high", reason: "the site is shown without encryption: everybody on the way can read and change it" });
  else if (base.port)
    add("encryption", "12.2.1", "encryption", { result: "SAFE", reason: "the site is encrypted and its certificate is accepted" });
  else {
    let plain = await look(`http://${base.host}/`).catch(() => null), open2 = plain && plain.last.status < 300 && new URL(plain.last.address).protocol === "http:";
    add("encryption", "12.2.1", "encryption", open2 ? { result: "HOLE PROVEN", severity: "medium", reason: "http:// shows the site too, without sending visitors on to https://" } : { result: "SAFE", reason: "the certificate is accepted, and http:// does not show the site" });
  }
  let owner = here;
  if (!here && encrypted) {
    let { code } = ownerCode(base.host), shown2 = await visit(`${base.origin}${PROOF_PATH}`).catch(() => null);
    owner = shown2?.status === 200 && shown2.text.trim() === code, visited++;
  }
  let limit = owner ? LIMITS.owner : LIMITS.anybody;
  say(`${base.host}: at most ${limit.pages} pages and ${limit.scripts} scripts, no attack`);
  let pages = [start], scripts = /* @__PURE__ */ new Set(), waiting = [start.address], known = new Set(waiting), collect = (page) => {
    for (let s of linked(page, /<script\b[^>]*\bsrc=["']?([^"'\s>]+)/gi))
      scripts.add(s);
    for (let l of linked(page, /<a\b[^>]*\bhref=["']([^"'#][^"']*)["']/gi))
      known.has(l) || new URL(l).origin !== base.origin || LEAVE_ALONE.test(l) || (known.add(l), waiting.push(l));
  };
  collect(start);
  for (let i = 1; i < waiting.length && pages.length < limit.pages && Date.now() < until; i++) {
    let page = await look(waiting[i]).catch(() => null);
    !page || page.leaves || new URL(page.last.address).origin !== base.origin || (pages.push(page.last), /html/i.test(page.last.type) && collect(page.last));
  }
  let opened = [];
  for (let s of [...scripts].filter((x) => new URL(x).origin === base.origin).slice(0, limit.scripts)) {
    if (Date.now() > until)
      break;
    let script = await look(s).catch(() => null);
    script?.last.status === 200 && opened.push(script.last);
  }
  findings.push(...headerFindings([...pages, ...opened], url.host, encrypted));
  let cookies = pages.flatMap((p) => p.headers["set-cookie"] ?? []).map(readCookie).filter((c) => /sess|sid|auth|token|jwt/i.test(c.name) && !/csrf|xsrf/i.test(c.name));
  findings.push(...cookieFindings([...new Map(cookies.map((c) => [c.name, c])).values()], url.host, encrypted)), visited++;
  let asked = await visit(start.address, { Origin: FOREIGN }).catch(() => null), readable = asked?.headers["access-control-allow-origin"] === FOREIGN && asked.headers["access-control-allow-credentials"] === "true";
  add("cross-site-reading", "3.4.2", "other websites", readable ? { result: "POSSIBLE", severity: "high", reason: "the site lets every website read its answers in the name of a visitor. If pages behind the login answer like this too, private data is open" } : { result: "SAFE", reason: "a made-up website may not read answers in the name of a visitor. Only the first page was asked, without a login" });
  let keys = [...pages, ...opened].flatMap((s) => keysIn(new URL(s.address).pathname, s.text, !0));
  for (let k of new Map(keys.map((k2) => [`${k2.kind} ${k2.file}`, k2])).values())
    add("leaked-key", "13.3.1", `${k.file}: ${k.kind}`, { result: k.sure ? "HOLE PROVEN" : "POSSIBLE", severity: k.sure ? "high" : "low", reason: k.sure ? `${k.kind} is in a file that everybody can open, line ${k.line}. Replace it where it was made, then keep it on the server` : `${k.kind} is in a public file, line ${k.line}; some are public on purpose, if they are limited to this website` });
  keys.length === 0 && add("leaked-key", "13.3.1", "keys in public files", { result: "SAFE", reason: `none in ${pages.length} pages and ${opened.length} scripts` });
  let shown = pages.flatMap((s) => {
    let answer = { status: s.status, type: s.type, text: s.text, headers: s.headers };
    return leaksIn(answer, { everybody: !0 }).filter((l) => l.field && !keys.some((k) => k.value === l.value)).map((l) => ({ ...l, at: new URL(s.address).pathname }));
  });
  for (let l of new Map(shown.map((x) => [`${x.what} ${x.field} ${x.at}`, x])).values())
    add("private-in-answers", "14.2.6", `${l.at}: ${l.field}`, { result: l.sure ? "HOLE PROVEN" : "POSSIBLE", severity: l.severity, reason: `the page shows everybody ${l.what} in the field \`${l.field}\`` });
  shown.length === 0 && add("private-in-answers", "14.2.6", "private data in pages", { result: "SAFE", reason: `no password, key or card data that SafeBuddy knows in ${pages.length} pages` });
  let failed = pages.find((s) => detailsIn({ status: s.status, type: s.type, text: s.text, headers: s.headers }, "\0"));
  failed && add("error-details", "16.5.1", new URL(failed.address).pathname, { result: "HOLE PROVEN", severity: "medium", reason: "an error page shows the code or the database error behind it" });
  let libraries = visibleLibraries([...scripts], opened);
  if (libraries.length === 0)
    add("old-library", "15.2.1", "visible libraries", { result: "NOT CHECKED", reason: "the site shows no library versions; with the code, SafeBuddy reads them from the lock file" });
  else
    try {
      let problems = await (o.lookUp ?? askOsv)(libraries);
      for (let l of libraries) {
        let mine = problems.get(keyOf(l));
        add("old-library", "15.2.1", `library ${l.name}`, mine ? { result: "HOLE PROVEN", severity: worst(mine.map((p) => p.severity)), reason: `version ${l.version} has ${mine.length} known problem${mine.length > 1 ? "s" : ""}, for example ${mine[0].id}: ${mine[0].summary}` } : { result: "SAFE", reason: `version ${l.version} has no known problem` });
      }
      notes.push(`Names and versions of ${libraries.length} libraries were compared with osv.dev; the website's address was not sent there.`);
    } catch (e) {
      add("old-library", "15.2.1", "visible libraries", { result: "NOT CHECKED", reason: `the public list could not be asked: ${e.message}` });
    }
  return Date.now() > until && notes.push(`The site answers slowly, so not all pages were opened: the check stops after ${TIME_MS / 1e3} seconds.`), { address: start.address, owner, visited, findings, notes };
}
var LINE = {
  "Content-Security-Policy": "Content-Security-Policy: default-src 'self'; frame-ancestors 'none'   (then add what your pages really load)",
  "Protection against framing": "Content-Security-Policy: frame-ancestors 'none'",
  "X-Content-Type-Options": "X-Content-Type-Options: nosniff",
  "Strict-Transport-Security": "Strict-Transport-Security: max-age=31536000; includeSubDomains"
};
function siteText(r) {
  let { findings } = r, host = new URL(r.address).host, part = (title, result) => {
    let mine = findings.filter((f) => f.result === result);
    return mine.length === 0 ? [] : ["", title, ...mine.map((f) => `- ${f.severity ? `[${f.severity}] ` : ""}${f.page}: ${f.reason}${result === "HOLE PROVEN" && LINE[f.page] ? `
    Send: ${LINE[f.page]}` : ""}`)];
  };
  return [
    `SafeBuddy light check of ${r.address}: ${r.visited} normal visits, no attack.`,
    ...part("Wrong:", "HOLE PROVEN"),
    ...part("Possible, for a person to judge:", "POSSIBLE"),
    ...part("Fine:", "SAFE"),
    ...part("Not checked:", "NOT CHECKED"),
    "",
    "This says nothing about logins, private data, payments or what the server does with input. For those, SafeBuddy needs the code and attacks a copy on this computer.",
    ...r.owner ? [] : [`More pages: if ${host} is yours, publish the code ${ownerCode(host).code} at ${ownerCode(host).where} and check again. Attacks never run on a website.`],
    ...r.notes
  ].join(`
`);
}
export {
  checkAddress,
  ownerCode,
  readAddress,
  siteText,
  visibleLibraries
};
