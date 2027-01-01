// packages/router/dist/devbuddyBridge.js
import { spawn } from "node:child_process";
import http from "node:http";
import { locateJar, noJar, realJava } from "../../mcp-server/dist/devbuddy.js";
var DEFAULT_DEVBUDDY_UI_PORT = 4101, DEFAULT_DEVBUDDY_PROXY_PORT = 4102, TOKEN_HEADER = "x-devbuddy-token", START_TIMEOUT_MS = 6e4, HIDE_CHAT_CSS = `
.panes > .pane.chat { display: none !important; }
.panes { grid-template-columns: minmax(0, 1fr) !important; display: block !important; }
.panes > .pane.results { width: 100% !important; max-width: none !important; }
#end-chat { display: none !important; }
`, TOKEN_PLACEHOLDER_JS = 'try{sessionStorage.setItem("devbuddy-token","via-ctx-proxy")}catch(e){}';
function devbuddyEnv(env) {
  let out = {};
  for (let [k, v] of Object.entries(env))
    /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(k) || (out[k] = v);
  return out;
}
function parsePageLink(line) {
  let m = /http:\/\/127\.0\.0\.1:(\d{2,5})\/#([A-Za-z0-9_-]{16,})/.exec(line);
  return m ? { port: Number(m[1]), token: m[2] } : null;
}
function injectIntoPage(html) {
  let head = '<link rel="stylesheet" href="/__ctx/hide-chat.css"><script src="/__ctx/token.js"></script>';
  return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + head) : head + html;
}
function allowLocalFraming(csp) {
  let fa = "frame-ancestors http://localhost:* http://127.0.0.1:*";
  return /frame-ancestors[^;]*/i.test(csp) ? csp.replace(/frame-ancestors[^;]*/i, fa) : `${csp}; ${fa}`;
}
function fixHeaders(h) {
  let out = { ...h };
  return delete out["x-frame-options"], typeof out["content-security-policy"] == "string" && (out["content-security-policy"] = allowLocalFraming(out["content-security-policy"])), out;
}
var DevBuddyBridge = class {
  opts;
  child = null;
  proxy = null;
  target = null;
  state = "stopped";
  note;
  lines = [];
  starting = null;
  constructor(opts = {}) {
    this.opts = opts;
  }
  get proxyPort() {
    return this.opts.proxyPort ?? Number(process.env.DEVBUDDY_PROXY_PORT ?? DEFAULT_DEVBUDDY_PROXY_PORT);
  }
  get uiPort() {
    return this.opts.uiPort ?? Number(process.env.DEVBUDDY_UI_PORT ?? DEFAULT_DEVBUDDY_UI_PORT);
  }
  status() {
    let jar = (this.opts.jar ?? (() => locateJar()))();
    return {
      state: this.state,
      jarFound: !!jar,
      url: this.state === "running" ? `http://127.0.0.1:${this.proxyPort}/` : null,
      note: this.note,
      lastLines: this.lines.slice(-12)
    };
  }
  /** Starts DevBuddy's dashboard and the proxy; resolves once the page answers. Safe to call twice. */
  start() {
    return this.state === "running" ? Promise.resolve(this.status()) : this.starting ? this.starting : (this.starting = this.doStart().finally(() => {
      this.starting = null;
    }), this.starting);
  }
  async doStart() {
    let jar = (this.opts.jar ?? (() => locateJar()))();
    if (!jar)
      return this.state = "failed", this.note = noJar(), this.status();
    this.state = "starting", this.note = void 0, this.lines = [];
    let child = spawn(realJava(this.opts.javaCmd ?? process.env.DEVBUDDY_JAVA ?? "java"), [...this.opts.launchArgs ? this.opts.launchArgs(jar) : ["-jar", jar], "ui", "--no-browser", "--port", String(this.uiPort)], {
      env: devbuddyEnv(process.env),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: !0
    });
    this.child = child;
    let killOnExit = () => child.kill();
    process.once("exit", killOnExit), child.once("exit", () => process.removeListener("exit", killOnExit));
    let linked = new Promise((resolve, reject) => {
      let timer = setTimeout(() => reject(new Error("DevBuddy did not start within 60 s")), START_TIMEOUT_MS), onData = (chunk) => {
        for (let raw of String(chunk).split(/\r?\n/)) {
          if (!raw.trim())
            continue;
          let link = parsePageLink(raw);
          this.lines.push(raw.replace(/#[A-Za-z0-9_-]{16,}/, "#<token>")), this.lines.length > 200 && this.lines.splice(0, this.lines.length - 200), link && (clearTimeout(timer), resolve(link));
        }
      };
      child.stdout?.on("data", onData), child.stderr?.on("data", onData), child.on("error", (e) => {
        clearTimeout(timer), reject(new Error(`could not start java: ${e.message}`));
      }), child.on("exit", (code) => {
        clearTimeout(timer), reject(new Error(`DevBuddy stopped (exit ${code})`));
      });
    });
    child.on("exit", (code) => {
      this.child === child && (this.child = null, this.target = null, this.state !== "stopped" && (this.state = "failed", this.note = `DevBuddy stopped (exit ${code}).`), this.closeProxy());
    });
    try {
      this.target = await linked, await this.openProxy(), this.state = "running";
    } catch (e) {
      this.state = "failed", this.note = e.message, this.child?.kill(), this.child = null, this.closeProxy();
    }
    return this.status();
  }
  async stop() {
    this.state = "stopped", this.note = void 0;
    let c = this.child;
    return this.child = null, this.target = null, this.closeProxy(), c && c.exitCode === null && c.kill(), this.status();
  }
  closeProxy() {
    this.proxy?.close(), this.proxy?.closeAllConnections?.(), this.proxy = null;
  }
  openProxy() {
    let server = http.createServer((req, res) => this.forward(req, res));
    return this.proxy = server, new Promise((resolve, reject) => {
      server.once("error", reject), server.listen(this.proxyPort, "127.0.0.1", () => resolve());
    });
  }
  forward(req, res) {
    let t = this.target;
    if (!t) {
      res.writeHead(503, { "Content-Type": "text/plain" }), res.end("DevBuddy is not running");
      return;
    }
    let host = (req.headers.host ?? "").toLowerCase();
    if (host !== `127.0.0.1:${this.proxyPort}` && host !== `localhost:${this.proxyPort}`) {
      res.writeHead(403), res.end();
      return;
    }
    if (req.method === "GET" && (req.url === "/__ctx/hide-chat.css" || req.url === "/__ctx/token.js")) {
      let css = req.url.endsWith(".css");
      res.writeHead(200, {
        "Content-Type": css ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff"
      }), res.end(css ? HIDE_CHAT_CSS : TOKEN_PLACEHOLDER_JS);
      return;
    }
    let headers = { ...req.headers };
    headers.host = `127.0.0.1:${t.port}`, headers.origin && (headers.origin = `http://127.0.0.1:${t.port}`), delete headers.referer, delete headers["accept-encoding"], headers[TOKEN_HEADER] = t.token;
    let isPage = req.method === "GET" && (req.url === "/" || req.url?.startsWith("/index.html") || req.url?.startsWith("/?")), up = http.request({ host: "127.0.0.1", port: t.port, method: req.method, path: req.url, headers }, (upRes) => {
      if (isPage && (upRes.headers["content-type"] ?? "").includes("text/html")) {
        let chunks = [];
        upRes.on("data", (c) => chunks.push(c)), upRes.on("end", () => {
          let body = Buffer.from(injectIntoPage(Buffer.concat(chunks).toString("utf-8")), "utf-8"), h = { ...fixHeaders(upRes.headers), "content-length": String(body.length) };
          delete h["transfer-encoding"], res.writeHead(upRes.statusCode ?? 502, h), res.end(body);
        });
        return;
      }
      res.writeHead(upRes.statusCode ?? 502, fixHeaders(upRes.headers)), upRes.pipe(res);
    });
    up.on("error", () => {
      res.headersSent || res.writeHead(502), res.end();
    }), req.pipe(up), res.on("close", () => up.destroy());
  }
};
export {
  DEFAULT_DEVBUDDY_PROXY_PORT,
  DEFAULT_DEVBUDDY_UI_PORT,
  DevBuddyBridge,
  HIDE_CHAT_CSS,
  allowLocalFraming,
  injectIntoPage,
  parsePageLink
};
