// packages/mcp-server/dist/safebuddy/client.js
import http from "node:http";
import { hiddenFields } from "./forms.js";
var HOST = "127.0.0.1", TIMEOUT_MS = 2e4, MAX_BYTES = 2e6, Visitor = class _Visitor {
  name;
  port;
  heard;
  cookies = /* @__PURE__ */ new Map();
  token;
  /** The answer to the login, for the cookies it sets. */
  welcome;
  constructor(name, port, heard) {
    this.name = name, this.port = port, this.heard = heard;
  }
  /** The same visitor with other cookies and token, for broken and edited logins. */
  copy(name, change) {
    let v = new _Visitor(name, this.port, this.heard);
    for (let [k, value] of this.cookies)
      v.cookies.set(k, /csrf|xsrf/i.test(k) ? value : change(value));
    return this.token !== void 0 && (v.token = change(this.token)), v;
  }
  get loggedIn() {
    return this.token !== void 0 || this.cookies.size > 0;
  }
  /** Pages are opened a few at a time, which can make a small database fail for a moment: such a page is opened again. */
  async send(method, pagePath, send = {}) {
    let answer = await this.sendOnce(method, pagePath, send);
    return method !== "GET" || answer.status < 500 ? answer : (await new Promise((r) => setTimeout(r, 200)), this.sendOnce(method, pagePath, send));
  }
  sendOnce(method, pagePath, { body, as = "json", headers = {} } = {}) {
    if (!pagePath.startsWith("/"))
      throw new Error(`a path must start with "/": ${pagePath}`);
    let payload = body === void 0 ? void 0 : as === "json" ? JSON.stringify(body) : new URLSearchParams(body).toString(), all = {
      Accept: "application/json, text/html;q=0.9, */*;q=0.8",
      ...payload === void 0 ? {} : {
        "Content-Type": as === "json" ? "application/json" : "application/x-www-form-urlencoded",
        "Content-Length": String(Buffer.byteLength(payload))
      },
      ...this.token !== void 0 ? { Authorization: `Bearer ${this.token}` } : {},
      ...this.cookies.size > 0 ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ") } : {},
      ...method === "GET" ? {} : this.formToken(),
      ...headers
    };
    return new Promise((resolve, reject) => {
      let req = http.request({ host: HOST, port: this.port, method, path: encodeURI(pagePath).replace(/%25/g, "%"), headers: all, agent: !1, timeout: TIMEOUT_MS }, (res) => {
        let chunks = [], size = 0;
        res.on("data", (c) => {
          size += c.length, size <= MAX_BYTES && chunks.push(c);
        }), res.on("error", reject), res.on("end", () => {
          this.keepCookies(res.headers["set-cookie"]);
          let text = Buffer.concat(chunks).toString("utf-8"), type = String(res.headers["content-type"] ?? ""), json;
          if (/json/i.test(type) || /^\s*[[{]/.test(text))
            try {
              json = JSON.parse(text);
            } catch {
            }
          let answer = { status: res.statusCode ?? 0, type, text, headers: res.headers, ...json === void 0 ? {} : { json } };
          this.heard?.({ who: this.name, method, path: pagePath, answer }), resolve(answer);
        });
      });
      req.on("timeout", () => req.destroy(new Error(`no answer from ${method} ${pagePath} in ${TIMEOUT_MS / 1e3} s`))), req.on("error", reject), req.end(payload);
    });
  }
  /** The app's own protection against other sites: a real visitor's browser sends this too. */
  formToken() {
    let value = [...this.cookies].find(([k]) => /csrf|xsrf/i.test(k))?.[1];
    return value ? { "X-CSRFToken": value, "X-XSRF-TOKEN": decodeURIComponent(value) } : {};
  }
  keepCookies(lines = []) {
    for (let line of lines) {
      let [pair, ...attributes] = line.split(";"), at = pair.indexOf("=");
      if (at < 1)
        continue;
      let [name, value] = [pair.slice(0, at).trim(), pair.slice(at + 1).trim()];
      !value || attributes.some((a) => /^\s*max-age=(?:0|-)/i.test(a) || /^\s*expires=/i.test(a) && Date.parse(a.split("=")[1]) < Date.now()) ? this.cookies.delete(name) : this.cookies.set(name, value);
    }
  }
};
function field(json, dotted) {
  return dotted.split(".").reduce((v, k) => typeof v == "object" && v !== null ? v[k] : void 0, json);
}
async function logIn(name, port, login, user, heard) {
  let v = new Visitor(name, port, heard), body = Object.fromEntries(Object.entries(login.body).map(([k, t]) => [
    k,
    t.replace(/\{(\w+)\}/g, (_, f) => {
      if (user[f] === void 0)
        throw new Error(`login.body uses {${f}}, but users.${name} has no "${f}"`);
      return user[f];
    })
  ]));
  login.page && Object.assign(body, { ...hiddenFields((await v.send("GET", login.page)).text, Object.keys(login.body)), ...body });
  let before = JSON.stringify([...v.cookies]), [method, ...rest] = login.request.split(" "), res = await v.send(method, rest.join(" "), { body, as: login.send });
  if (v.welcome = res, login.token) {
    let token = field(res.json, login.token);
    if (typeof token != "string" || !token)
      throw new Error(`login as ${name} failed: no "${login.token}" in the answer (status ${res.status})`);
    v.token = token;
  } else if (res.status >= 400 || JSON.stringify([...v.cookies]) === before)
    throw new Error(`login as ${name} failed: status ${res.status}${res.status < 400 ? ", and no cookie was set" : ""}`);
  return v;
}
export {
  Visitor,
  logIn
};
