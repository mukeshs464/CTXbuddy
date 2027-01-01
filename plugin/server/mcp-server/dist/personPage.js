// packages/mcp-server/dist/personPage.js
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
var ANSWER_MS = 10 * 6e4, CLOSED_MS = 6e3, OPENS_MS = 2 * 6e4, KEPT_MS = 2 * 36e5, MAX_BODY = 64 * 1024, openLink = (link) => new Promise((resolve) => {
  let [cmd, args] = process.platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", link]] : [process.platform === "darwin" ? "open" : "xdg-open", [link]], late = setTimeout(() => resolve(null), 5e3), end = (why) => (clearTimeout(late), resolve(why));
  try {
    let child = spawn(cmd, args, { stdio: "ignore", detached: !0, windowsHide: !0 });
    child.on("error", () => end("this computer has no program that opens a browser")), child.on("exit", (code) => end(code ? "the browser could not be started" : null)), child.unref();
  } catch {
    end("this computer has no program that opens a browser");
  }
}), plain = (s) => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"), same = (a, b) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest()), secret = () => randomBytes(32).toString("hex"), STYLE = `:root{color-scheme:light dark}body{font:17px/1.5 system-ui,sans-serif;max-width:46rem;margin:2.5rem auto;padding:0 1.25rem}
h1{font-size:1.6rem;line-height:1.25}label,.row{display:block;border:1px solid #8886;border-radius:.6rem;padding:.9rem 1rem;margin:.7rem 0}
label{cursor:pointer}label input{width:1.2rem;height:1.2rem;margin-right:.6rem;vertical-align:-.15rem}b{font-weight:600}.d{display:block;margin:.3rem 0 0 1.95rem}
.row .d{margin-left:0}button{font:inherit;font-weight:600;padding:.6rem 1.3rem;border-radius:.6rem;border:1px solid #8888;margin:.4rem .6rem .4rem 0;cursor:pointer}
button.yes{background:#1a6b3c;border-color:#1a6b3c;color:#fff}.small{font-size:.88rem;opacity:.85;margin-top:2rem}.small li,li{overflow-wrap:anywhere}.p{color:#b3261e}
@media(prefers-color-scheme:dark){.p{color:#ffb4ab}}`, SCRIPT = `document.addEventListener("keydown",function(k){if(k.key==="Enter"&&k.target.tagName==="INPUT")k.preventDefault()});var n=0,e=new EventSource("events");e.onopen=function(){n=0};e.addEventListener("new",function(){e.close();location.reload()});
e.onerror=function(){if(++n>8){e.close();document.getElementById("gone").textContent="DevBuddy is not running any more. Nothing can be answered here."}};`, PersonPage = class _PersonPage {
  shown;
  closedMs;
  link = secret();
  cookie = secret();
  token = secret();
  base = `/${randomBytes(12).toString("hex")}/`;
  server;
  origin = "";
  linkUsed = !1;
  seen = !1;
  said;
  give;
  answered = new Promise((r) => this.give = r);
  after;
  open = /* @__PURE__ */ new Set();
  timers = /* @__PURE__ */ new Set();
  /** The person called the row with this number normal; the answer is what the page says then, or null when it was not kept. */
  onNormal;
  constructor(shown, closedMs) {
    this.shown = shown, this.closedMs = closedMs, this.server = http.createServer((q, r) => {
      this.handle(q, r).catch(() => r.headersSent ? r.destroy() : this.send(r, 500, "Something went wrong here."));
    });
  }
  /** Opens the page in the browser. The answer comes from {@link answer}. */
  static async ask(shown, open = openLink, times = {}) {
    let page = new _PersonPage(shown, times.closed ?? CLOSED_MS);
    try {
      await new Promise((ok, bad) => page.server.once("error", bad).listen(0, "127.0.0.1", ok));
    } catch {
      return page.end({ yes: !1, end: "not opened", why: "no free port was found on this computer" }), page;
    }
    page.server.unref(), page.origin = `http://127.0.0.1:${page.server.address().port}`, page.later(times.answer ?? ANSWER_MS, () => page.end({ yes: !1, end: "no answer" })), page.later(KEPT_MS, () => page.close());
    let why = await open(`${page.origin}/${page.link}`).catch(() => "the browser could not be started");
    return why ? page.end({ yes: !1, end: "not opened", why }) : page.later(times.opens ?? OPENS_MS, () => page.seen || page.end({ yes: !1, end: "not opened", why: "the browser did not open it" })), page;
  }
  answer() {
    return this.answered;
  }
  /** What the page shows from now on, after the answer. */
  show(after) {
    this.after = after;
    for (let r of this.open)
      r.write(`event: new
data: 1

`);
  }
  close() {
    for (let t of this.timers)
      clearTimeout(t);
    for (let r of this.open)
      r.end();
    this.server.close(), this.server.closeAllConnections();
  }
  later(ms, then) {
    let t = setTimeout(then, ms);
    t.unref?.(), this.timers.add(t);
  }
  end(s) {
    this.said || (this.said = s, this.give(s), !s.yes && s.end !== "no" && s.end !== "nothing chosen" && this.show({ title: "Not run", lines: [s.end === "no answer" ? "There was no answer in 10 minutes, which counts as a no." : "This page was closed, which counts as a no."] }), !s.yes && s.end === "not opened" && this.close());
  }
  send(r, status, body, more = {}) {
    r.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin", ...more }), r.end(body);
  }
  async handle(q, r) {
    let no = () => this.send(r, 403, "Not allowed.");
    if (q.headers.host !== this.origin.slice(7) || q.headers.origin !== void 0 && q.headers.origin !== this.origin)
      return no();
    let url = q.url ?? "/";
    if (q.method === "GET" && same(url, `/${this.link}`))
      return this.linkUsed ? this.send(r, 410, "This link was used already. It works only once.") : (this.linkUsed = !0, this.send(r, 303, "", { Location: this.base, "Set-Cookie": `devbuddy=${this.cookie}; Path=${this.base}; HttpOnly; SameSite=Strict` }));
    let cookie = /(?:^|;\s*)devbuddy=([0-9a-f]+)/.exec(q.headers.cookie ?? "")?.[1] ?? "";
    if (!same(cookie, this.cookie) || !url.startsWith(this.base))
      return no();
    let what = url.slice(this.base.length);
    if (q.method === "GET" && what === "") {
      this.seen = !0;
      let nonce = randomBytes(16).toString("base64"), csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`;
      return this.send(r, 200, this.html(nonce), { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": csp, "X-Frame-Options": "DENY" });
    }
    if (q.method === "GET" && what === "events")
      return this.listen(r);
    if (q.method !== "POST" || what !== "answer" && what !== "normal")
      return this.send(r, 404, "There is nothing here.");
    if (q.headers.origin !== this.origin)
      return no();
    let form = await this.body(q);
    if (!form || !same(form.get("token") ?? "", this.token))
      return no();
    if (what === "normal")
      await this.normal(Number(form.get("row") ?? "x"));
    else {
      if (this.said)
        return this.send(r, 303, "", { Location: this.base });
      let answer = form.get("answer");
      if (answer !== "yes" && answer !== "no")
        return this.send(r, 303, "", { Location: this.base });
      let all = (this.shown.choices ?? []).map((_, i) => i), chosen = all.filter((i) => form.getAll("choice").includes(String(i)));
      answer === "no" ? (this.show({ title: "Not run: you said no", lines: ["You can close this page."] }), this.end({ yes: !1, end: "no" })) : all.length && !chosen.length ? (this.show({ title: "Not run: no test was chosen", lines: ["You can close this page."] }), this.end({ yes: !1, end: "nothing chosen" })) : (this.after ??= { title: "Thank you", lines: ["DevBuddy is starting."] }, this.end({ yes: !0, chosen }));
    }
    this.send(r, 303, "", { Location: this.base });
  }
  async normal(row) {
    let it = this.after?.rows?.[row];
    if (!it?.problem || it.normal || !this.onNormal)
      return;
    it.normal = !0;
    let text = await this.onNormal(row).catch(() => null);
    text === null && (it.normal = !1), it.text = text ?? `${it.text} (DevBuddy could not keep that this is normal.)`;
  }
  body(q) {
    return new Promise((resolve) => {
      let text = "";
      q.setEncoding("utf-8"), q.on("data", (c) => {
        text += c, text.length > MAX_BODY && (resolve(null), q.destroy());
      }), q.on("end", () => resolve(new URLSearchParams(text))), q.on("error", () => resolve(null));
    });
  }
  listen(r) {
    r.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" }), r.write(`retry: 1000

`), this.open.add(r);
    let alive = setInterval(() => r.write(`: here

`), 15e3);
    alive.unref?.(), r.on("close", () => {
      clearInterval(alive), this.open.delete(r), this.said || this.later(this.closedMs, () => this.open.size || this.end({ yes: !1, end: "closed" }));
    });
  }
  /** The Enter key on a box presses the first button of a form, so that one is hidden and answers nothing. */
  html(nonce) {
    let p = (lines = []) => lines.map((l) => `<p>${plain(l)}</p>`).join(""), hidden = `<input type="hidden" name="token" value="${this.token}">`, s = this.shown, a = this.after, body = a ? `<h1>${plain(a.title)}</h1>${p(a.lines)}${(a.rows ?? []).map((row, i) => `<div class="row"><b>${plain(row.title)}</b><span class="d${row.problem && !row.normal ? " p" : ""}">${plain(row.text)}</span>${row.problem && !row.normal ? `<form method="post" action="normal">${hidden}<input type="hidden" name="row" value="${i}"><button>This is normal in my app</button></form>` : ""}</div>`).join("")}<div class="small">${p(a.foot)}</div>` : `<h1>${plain(s.title)}</h1><form method="post" action="answer" autocomplete="off"><button name="answer" value="" hidden></button>${hidden}${p(s.lines)}${(s.choices ?? []).map((c, i) => `<label><input type="checkbox" name="choice" value="${i}" checked><b>${plain(c.title)}</b><span class="d">${plain(c.detail)}</span></label>`).join("")}${p(s.after)}<p><button class="yes" name="answer" value="yes">${plain(s.yes)}</button><button name="answer" value="no">${plain(s.no)}</button></p>${s.covers ? `<div class="small"><p>${plain(s.covers.title)}</p><ul>${s.covers.lines.map((l) => `<li>${plain(l)}</li>`).join("")}</ul></div>` : ""}</form>`;
    return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DevBuddy</title><style nonce="${nonce}">${STYLE}</style></head><body>${body}<p id="gone" class="p"></p><script nonce="${nonce}">${SCRIPT}</script></body></html>`;
  }
};
export {
  ANSWER_MS,
  PersonPage,
  openLink,
  plain
};
