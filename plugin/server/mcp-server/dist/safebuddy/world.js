// packages/mcp-server/dist/safebuddy/world.js
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { inBoth, textsOf, worked } from "./answers.js";
import { fillForm } from "./forms.js";
import { logIn, Visitor } from "./client.js";
import { atOnce } from "./pool.js";
import { Shown } from "./shown.js";
import { paramsOf } from "./surface.js";
var NAMES = { nobody: "nobody", a: "user A", b: "user B", admin: "the admin" }, ENDS_SESSION = /log-?out|sign-?out/i, ONLY_ONCE = /delete|remove|close|deactivate|password/i, ROLE_FIELD = /^(?:role|roles|user_?role|is_?admin|admin|is_?staff|is_?superuser|user_?type|permissions?)$/i, NOT_COPIED = /^(?:_?id|.*_id|.*Id|uuid|password|created.*|updated.*|.*_at|.*At|date.*|status)$/, isObject = (v) => typeof v == "object" && v !== null && !Array.isArray(v), patterns = /* @__PURE__ */ new Map();
function fits(path, address) {
  let pattern = patterns.get(path);
  return pattern || (pattern = new RegExp(`^${path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:\w+/g, "[^/]+")}$`), patterns.set(path, pattern)), pattern.test(address);
}
var linksIn = (a) => /html/i.test(a.type) ? [...a.text.matchAll(/(?:href|action)=["']([^"'?#]+)["'?#]/g)].map((m) => m[1]) : [];
function rowsOf(json) {
  if (Array.isArray(json))
    return json.filter(isObject);
  if (!isObject(json))
    return [];
  let list = Object.values(json).find((v) => Array.isArray(v) && v.some(isObject));
  return list ? list.filter(isObject) : [];
}
function idOf(item, param) {
  let value = [param, "id", "_id", "uuid", "slug", "number", ...Object.keys(item).filter((k) => /^\w+_?id$/i.test(k) && !/user|owner|customer/i.test(k))].map((k) => item[k]).find((v) => typeof v == "string" || typeof v == "number");
  return value === void 0 ? void 0 : String(value);
}
var World = class {
  cfg;
  app;
  rows;
  notes;
  visitors = {};
  lists = /* @__PURE__ */ new Map();
  used = /* @__PURE__ */ new Set();
  /** Worked out from `lists`, and thrown away when they change. */
  links = /* @__PURE__ */ new Map();
  privateTexts = /* @__PURE__ */ new Map();
  fewestParams = /* @__PURE__ */ new Map();
  made = [];
  /** `role: { user: "customer", admin: "admin" }`, as the app's own pages show it. */
  roleFields = [];
  /** What the answers give away, collected from all requests. */
  shown;
  heard = (asked) => this.shown.look(asked);
  constructor(cfg, app, rows, notes = []) {
    this.cfg = cfg, this.app = app, this.rows = rows, this.notes = notes, this.shown = new Shown(cfg, rows, app.dir);
  }
  marker(who = "x") {
    return `sb${who}${randomBytes(6).toString("base64url").toLowerCase().replace(/[^0-9a-z]/g, "0").padEnd(8, "0").slice(0, 8)}`;
  }
  get(who) {
    let v = this.visitors[who];
    if (!v)
      throw new Error(`${NAMES[who]} is not set up`);
    return v;
  }
  has(who) {
    return this.visitors[who] !== void 0;
  }
  /** Logs everybody in and gives each user something of their own. */
  async open() {
    let looked = this.lists.size > 0 && this.cfg.make.length === 0;
    if (!looked)
      for (let old of [this.lists, this.links, this.privateTexts])
        old.clear();
    this.used.clear(), this.made = [];
    let { login, users } = this.cfg, nobody = new Visitor("nobody", this.app.port, this.heard);
    this.visitors.nobody = nobody, login?.page && await nobody.send("GET", login.page);
    for (let who of ["a", "b", "admin"]) {
      let user = users[who];
      this.visitors[who] = user && login ? await logIn(who, this.app.port, login, user, this.heard) : void 0;
    }
    let before = this.app.databaseStamp(), wrote = !1;
    for (let who of ["a", "b"])
      this.has(who) && (wrote = await this.make(who) || wrote);
    if (wrote && before !== null && before === this.app.databaseStamp())
      throw new Error("The app saved test data, but not in the test database from safebuddy.yml, so it may be using a real one. No attack was sent.");
    looked || (await Promise.all(["nobody", "a", "b", "admin"].filter((who) => this.has(who)).map((who) => this.look(who))), this.findRoles());
  }
  async reset() {
    await this.app.reset(), await this.open();
  }
  /** Creates the things in `make:` for one user. */
  async make(who) {
    let any = !1;
    for (let { request, body } of this.cfg.make) {
      let [method, path] = request.split(" "), answer = await this.get(who).send(method, path, { body: this.fillMarker(body, this.marker(who)), as: this.cfg.login?.send });
      if (!worked(answer))
        throw new Error(`make: ${request} as ${NAMES[who]} failed with status ${answer.status}`);
      this.made.push({ who, request, answer }), any = !0;
    }
    return any;
  }
  /**
   * Opens the pages without a parameter, to learn what each person sees. One after the other: an app may show
   * a message on whatever page its visitor opens next, and what is learned must not depend on chance.
   */
  async look(who) {
    let open = async (p) => {
      this.lists.set(`${who} ${p}`, await this.get(who).send("GET", p)), this.links.delete(who), this.privateTexts.clear();
    };
    for (let p of this.simplePages())
      await open(p);
    for (let depth = 0; depth < 2; depth++) {
      let items = this.rows.filter(({ page: p }) => p.method === "GET" && paramsOf(p.path).length > 0 && !ENDS_SESSION.test(p.path) && !ONLY_ONCE.test(p.path)).flatMap(({ page }) => this.addressesFor(page.path, who).slice(0, 1)).filter((address) => !this.lists.has(`${who} ${address}`));
      for (let address of new Set(items))
        await open(address);
    }
  }
  simplePages() {
    return this.rows.map((r) => r.page).filter((p) => p.method === "GET" && paramsOf(p.path).length === 0 && !ENDS_SESSION.test(p.path)).map((p) => p.path);
  }
  seen(who, path) {
    return this.lists.get(`${who} ${path}`);
  }
  /** Every page that was opened, with its answer. */
  *allSeen() {
    for (let [key, answer] of this.lists) {
      let at = key.indexOf(" ");
      yield { who: key.slice(0, at), path: key.slice(at + 1), answer };
    }
  }
  findRoles() {
    if (this.roleFields = [], !(!this.has("admin") || !this.has("b")))
      for (let { page } of this.rows) {
        let [user, admin] = [this.seen("b", page.path)?.json, this.seen("admin", page.path)?.json];
        if (!(page.method !== "GET" || !isObject(user) || !isObject(admin)))
          for (let field of Object.keys(admin))
            ROLE_FIELD.test(field) && JSON.stringify(user[field]) !== JSON.stringify(admin[field]) && this.roleFields.push({ path: page.path, field, user: user[field], admin: admin[field] });
      }
  }
  /** An admin page that user B is refused and the admin is not: it shows whether B became an admin. */
  adminDoor() {
    return this.rows.find(({ page, level, sure }) => {
      let [user, admin] = [this.seen("b", page.path), this.seen("admin", page.path)];
      return page.method === "GET" && level === "admin" && sure && user && admin && !worked(user) && worked(admin);
    })?.page.path;
  }
  /** Texts `who` may see anyway, on any page they may use, except on `path`. */
  known(who, path) {
    let out = /* @__PURE__ */ new Set();
    for (let { page, level, sure } of this.rows) {
      if (page.path === path || level === "admin" && who !== "admin" || who === "nobody" && sure && level !== "anyone")
        continue;
      let answer = this.seen(who, page.path);
      if (page.method === "GET" && answer && worked(answer))
        for (let t of textsOf(answer))
          out.add(t);
    }
    return out;
  }
  /** Texts that belong to this user alone: on their private pages, and on nobody else's. */
  privateOf(who) {
    let known = this.privateTexts.get(who);
    if (known)
      return known;
    let pages = this.rows.filter((r) => r.sure && r.page.method === "GET" && (r.level === "user" || r.level === "owner")), textsFor = (w) => new Set(pages.flatMap(({ page }) => [...this.seen(w, page.path) ? textsOf(this.seen(w, page.path)) : []])), others = textsFor(who === "a" ? "b" : "a"), own = new Set([...textsFor(who)].filter((t) => !others.has(t)));
    return this.privateTexts.set(who, own), own;
  }
  /** What `attacker` got to see that only the right user should. */
  async leaked(row, attacker, got, right, owner) {
    if (!worked(got))
      return [];
    let known = this.known(attacker, row.page.path), own = paramsOf(row.page.path).length > 0 && attacker !== "nobody" ? this.itemsOf(row.page.path, attacker, owner) : [];
    if (own !== "shared" && own[0])
      for (let t of textsOf(await this.get(attacker).send("GET", own[0])))
        known.add(t);
    let shared = inBoth(textsOf(right), textsOf(got)).filter((t) => !known.has(t));
    if (row.sure || owner !== "a" && owner !== "b")
      return shared;
    let theirs = this.privateOf(owner);
    return shared.filter((t) => theirs.has(t));
  }
  /** Addresses that fit `path` and that `who` finds in the app: ids in lists, and links and forms on pages. */
  addressesFor(path, who) {
    let out = [], at = path.lastIndexOf("/:"), parent = path.slice(0, at), params = paramsOf(path);
    if (params.length === 1) {
      let add = (item) => {
        let id = idOf(item, params[0]);
        id && out.push(path.replace(/:\w+/, encodeURIComponent(id)));
      };
      rowsOf((this.seen(who, parent) ?? this.seen(who, `${parent}/`))?.json).forEach(add);
      for (let m of this.made)
        m.who === who && m.request.split(" ")[1].replace(/\/$/, "") === parent && isObject(m.answer.json) && add(m.answer.json);
    }
    for (let link of this.linksFor(who))
      fits(path, link) && out.push(link);
    return [...new Set(out)].filter((address) => !this.servedByAnother(path, address));
  }
  /** All links that `who` sees. Collected once: there are many, and every page of the app asks for them. */
  linksFor(who) {
    let links = this.links.get(who);
    return links || (links = new Set([...this.lists].filter(([key]) => key.startsWith(`${who} `)).flatMap(([, answer]) => linksIn(answer))), this.links.set(who, links)), links;
  }
  /** `/orders/new` fits `/orders/:id`, but belongs to a page of its own. */
  servedByAnother(path, address) {
    let params = this.fewestParams.get(address);
    return params === void 0 && (params = Math.min(...this.rows.filter((r) => fits(r.page.path, address)).map((r) => paramsOf(r.page.path).length), 99), this.fewestParams.set(address, params)), params < paramsOf(path).length;
  }
  /**
   * Addresses of items that `who` has and `other` has not. "shared" means everybody sees the same
   * items; an empty list means this user has none.
   */
  itemsOf(path, who, other) {
    let mine = this.addressesFor(path, who);
    if (!other)
      return mine;
    let theirs = new Set(this.addressesFor(path, other)), own = mine.filter((address) => !theirs.has(address));
    return mine.length > 0 && own.length === 0 ? "shared" : own;
  }
  /** An item of this user that no attack has touched yet: one that is left, a new one from `make:`, or all of them after a clean start. */
  async freshItem(path, who, other) {
    for (let next of ["make", "reset", "stop"]) {
      let items = this.itemsOf(path, who, other);
      if (items === "shared")
        return items;
      for (let free of items.filter((i) => !this.used.has(i)))
        if (this.used.add(free), await this.itemNow(free, path, who) !== null)
          return free;
      next === "make" && this.cfg.make.length > 0 && (who === "a" || who === "b") ? (await this.make(who), await this.look(who)) : next === "reset" && items.length > 0 && await this.reset();
    }
    return null;
  }
  /** How the item looks to its owner now: its own page, or its line in the list. Null when it is gone. */
  async itemNow(address, path, who) {
    let at = path.lastIndexOf("/:"), has = (p) => this.rows.some((r) => r.page.method === "GET" && r.page.path === p);
    if (has(path)) {
      let answer2 = await this.get(who).send("GET", address);
      return worked(answer2) ? answer2.json !== void 0 ? JSON.stringify(answer2.json) : [...textsOf(answer2)].join(`
`) : null;
    }
    let parent = [path.slice(0, at), `${path.slice(0, at)}/`].find(has);
    if (!parent)
      return;
    let id = decodeURIComponent(address.slice(at).split("/").filter(Boolean)[0] ?? ""), answer = await this.get(who).send("GET", parent), item = rowsOf(answer.json).find((r) => idOf(r, paramsOf(path)[0]) === id);
    return answer.json !== void 0 ? item ? JSON.stringify(item) : null : answer.text.includes(id) ? id : null;
  }
  /** Does a page of one of these people show this word? */
  async shows(word, people) {
    for (let who of people) {
      if (!this.has(who))
        continue;
      if ((await atOnce(this.simplePages(), async (p) => (await this.get(who).send("GET", p)).text.includes(word))).includes(!0))
        return !0;
    }
    return !1;
  }
  /** A request body the page accepts, with `marker` in it: from the config, or from what the page shows. */
  async bodyFor(row, marker, who, address = row.page.path) {
    let { id, path } = row.page, file = this.cfg.app.bodies[id], given = this.cfg.bodies[id] ?? this.cfg.make.find((m) => m.request === id)?.body ?? (file ? JSON.parse(fs.readFileSync(file, "utf-8")) : void 0);
    if (given !== void 0)
      return this.fillMarker(given, marker);
    if (row.page.method === "DELETE")
      return;
    let shown;
    if (this.rows.some((r) => r.page.method === "GET" && r.page.path === path))
      shown = (await this.get(who).send("GET", address)).json;
    else if (paramsOf(path).length > 0) {
      let now = await this.itemNow(address, path, who);
      shown = now?.startsWith("{") ? JSON.parse(now) : void 0;
    }
    if (!isObject(shown))
      return this.formBody(address, marker, who);
    let fields = Object.entries(shown).filter(([k, v]) => !NOT_COPIED.test(k) && !ROLE_FIELD.test(k) && ["string", "number", "boolean"].includes(typeof v)), body = Object.fromEntries(fields.map(([k, v]) => [k, typeof v == "string" ? /mail/i.test(k) ? `${marker}@safebuddy.test` : /phone|zip|post_?code|country|currency|url/i.test(k) ? v : marker : v]));
    return Object.keys(body).length > 0 ? body : void 0;
  }
  /** The form that leads to `address`, filled in as the page shows it, with the marker in its text fields. */
  async formBody(address, marker, who) {
    let pages = [...this.lists].filter(([key, a]) => key.startsWith(`${who} `) && a.text.includes(`action="${address}"`)).map(([, a]) => a.text), own = await this.get(who).send("GET", address);
    worked(own) && pages.unshift(own.text);
    for (let html of pages) {
      let body = fillForm(html, address, html === own.text, marker);
      if (body)
        return body;
    }
  }
  /** Puts the marker where the config says `{marker}`, else in the first text that is free: an order for the currency "x7k2" is refused. */
  fillMarker(body, marker) {
    let text = JSON.stringify(body ?? {});
    if (text.includes("{marker}"))
      return JSON.parse(text.replaceAll("{marker}", marker));
    let copy = JSON.parse(text);
    if (isObject(copy)) {
      let key = Object.keys(copy).find((k) => typeof copy[k] == "string" && !/pass|mail|phone|zip|code|country|currency|url|sku|quantity|qty|price|amount/i.test(k) && !/(?:^|_)id$|Id$/.test(k));
      key && (copy[key] = marker);
    }
    return copy;
  }
  /** This user's own id, for attacks that pretend to be them. */
  userId(who) {
    for (let { page } of this.rows) {
      let json = this.seen(who, page.path)?.json;
      if (page.method !== "GET" || page.path.includes("admin"))
        continue;
      let owner = rowsOf(json).map((r) => Object.entries(r).find(([k]) => /^(?:user|owner|customer)_?id$/i.test(k))?.[1]).find((v) => v !== void 0);
      if (owner !== void 0)
        return String(owner);
    }
  }
};
export {
  ENDS_SESSION,
  NAMES,
  ONLY_ONCE,
  World,
  idOf,
  rowsOf
};
