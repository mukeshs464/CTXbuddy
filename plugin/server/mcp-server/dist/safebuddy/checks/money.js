// packages/mcp-server/dist/safebuddy/checks/money.js
import { textsOf, worked } from "../answers.js";
import { paramsOf } from "../surface.js";
import { ENDS_SESSION, NAMES, rowsOf, idOf } from "../world.js";
import { proofOf } from "./check.js";
var isObject = (v) => typeof v == "object" && v !== null && !Array.isArray(v), ORDERS = /order|cart|basket|checkout|purchase|booking|\bbuy\b|ticket|subscri|reserv|donat|\btips?\b|transfer|withdraw|deposit|top-?up|wallet|gift-?card/i, CHOSEN = /donat|\btips?\b|transfer|withdraw|deposit|top-?up|wallet|\bbids?\b|pledge/i, WEBHOOK = /web-?hook|\bipn\b|(?:payment|stripe|paypal|razorpay).*(?:callback|notif|event)/i, words = (name) => name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase(), nameIs = (pattern) => (name) => pattern.test(words(name)), isMoney = nameIs(/(?:^|_)(?:price|total|subtotal|amount|cost|cents|paise)(?:_|$)/), isTotal = nameIs(/(?:^|_)(?:total|amount|cost)(?:_|$)/), isDiscount = nameIs(/(?:^|_)(?:discount|rebate)(?:_|$)/), isQuantity = nameIs(/^(?:qty|quantity|count|units|seats|nights)$|_(?:qty|quantity)$/), isCurrency = nameIs(/^currency(?:_code)?$/), isPaid = nameIs(/^(?:status|state|paid|is_paid|paid_at|paid_cents|payment_status|payment_state|order_status)$/), CENTS = 137, WHOLE = 1.37, MAX_CLAIMS = 14, moneyOf = (v) => typeof v == "number" ? v : typeof v == "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim()) ? Number(v) : null;
function* leaves(json, name = "") {
  if (Array.isArray(json))
    for (let v of json)
      yield* leaves(v, name);
  else if (isObject(json))
    for (let [k, v] of Object.entries(json))
      yield* leaves(v, k);
  else
    yield [name, json];
}
var PRICE_IN_TEXT = /(-?)\s?(?:[£$€₹¥]|\b(?:Rs\.?|USD|EUR|INR|GBP))\s?(-?\d[\d,]*(?:\.\d+)?)/g;
function read(parts, texts = []) {
  let all = parts.flatMap((p) => [...leaves(p)]), money = all.flatMap(([k, v]) => isMoney(k) && !isDiscount(k) && moneyOf(v) !== null ? [[k, moneyOf(v)]] : []);
  for (let t of texts)
    for (let [, minus, amount] of t.matchAll(PRICE_IN_TEXT))
      money.push(["text", Number(`${minus}${amount.replace(/,/g, "")}`.replace("--", "-"))]);
  return {
    money,
    quantities: all.flatMap(([k, v]) => isQuantity(k) && moneyOf(v) !== null ? [moneyOf(v)] : []),
    currency: all.find(([k, v]) => isCurrency(k) && typeof v == "string")?.[1],
    paid: new Map(all.filter(([k, v]) => isPaid(k) && !isObject(v)))
  };
}
var sum = (s, which) => JSON.stringify(s.money.filter(([k]) => which(k)).sort()), Till = class _Till {
  world;
  row;
  who;
  address;
  watched;
  constructor(world, row, who, address, watched) {
    this.world = world, this.row = row, this.who = who, this.address = address, this.watched = watched;
  }
  /** `free`: an item that nothing has touched yet. */
  static async at(world, row) {
    let who = world.has("a") ? "a" : "nobody", address = row.page.path;
    if (paramsOf(address).length > 0) {
      let found = who === "a" ? await world.freshItem(address, "a", "b") : null, chosen = found && found !== "shared" ? found : world.itemsOf(address, who)[0];
      if (!chosen)
        return { result: "NOT CHECKED", reason: `no item of ${NAMES[who]} was found for this address; add a request that creates one under \`make\` in safebuddy.yml` };
      address = chosen;
    }
    let watched = world.rows.filter((r) => r.level !== "admin").map((r) => r.page).filter((p) => p.method === "GET" && paramsOf(p.path).length === 0 && !ENDS_SESSION.test(p.path)).filter((p) => {
      let seen = world.seen(who, p.path);
      return !seen || !worked(seen) ? !1 : ORDERS.test(p.path) || [...leaves(seen.json)].some(([k]) => isTotal(k) || isPaid(k));
    });
    return new _Till(world, row, who, address, watched.slice(0, 8).map((p) => p.path));
  }
  /** The page of one order, where its address starts with this one. */
  get itemPage() {
    let base = this.row.page.path.replace(/\/$/, "");
    return this.world.rows.map((r) => r.page).find((p) => p.method === "GET" && paramsOf(p.path).length === 1 && p.path.replace(/\/:\w+\/?$/, "") === base)?.path;
  }
  open = async (path) => this.world.get(this.who).send("GET", path);
  async lists() {
    let out = /* @__PURE__ */ new Map();
    for (let p of this.watched)
      out.set(p, await this.open(p));
    return out;
  }
  /**
   * Sends one order and reads it back from the app's pages. `shown` is null when no page shows it, `said` is
   * what the answer alone claims, and `was` is the item before, where the address names one.
   */
  async order(body) {
    let { world, row, who, address } = this, item = paramsOf(row.page.path).length > 0, before = await this.lists(), old = item ? await world.itemNow(address, row.page.path, who) : null, was = old?.startsWith("{") ? read([JSON.parse(old)]) : null, answer = await world.get(who).send(row.page.method, address, { body, as: world.cfg.login?.send }), said = read([answer.json]), ok = worked(answer);
    if (!ok)
      return { answer, ok, shown: null, said, was };
    if (item) {
      let now = await world.itemNow(address, row.page.path, who);
      if (now?.startsWith("{"))
        return { answer, ok, shown: read([JSON.parse(now)]), said, was };
    }
    let id = isObject(answer.json) && this.itemPage ? idOf(answer.json, paramsOf(this.itemPage)[0]) : void 0;
    if (id !== void 0) {
      let page = await this.open(this.itemPage.replace(/:\w+/, encodeURIComponent(id)));
      if (worked(page) && isObject(page.json))
        return { answer, ok, shown: read([page.json]), said, was };
    }
    let fresh = [], texts = [];
    for (let [path, now] of await this.lists()) {
      let old2 = before.get(path);
      if (now.json !== void 0) {
        let known = new Set(rowsOf(old2?.json).map((r) => JSON.stringify(r)));
        fresh.push(...rowsOf(now.json).filter((r) => !known.has(JSON.stringify(r)))), isObject(now.json) && JSON.stringify(now.json) !== JSON.stringify(old2?.json) && fresh.push(Object.fromEntries(Object.entries(now.json).filter(([, v]) => !Array.isArray(v))));
      } else {
        let known = old2 ? textsOf(old2) : /* @__PURE__ */ new Set();
        texts.push(...[...pricesIn(now)].filter((t) => !pricesIn(old2).has(t) && !known.has(t)));
      }
    }
    return { answer, ok, shown: fresh.length + texts.length > 0 ? read(fresh, texts) : null, said, was };
  }
  proof(body, answer) {
    return proofOf(this.who, `${this.row.page.method} ${this.address}${body ? ` ${JSON.stringify(body)}` : ""}`, answer);
  }
}, pricesIn = (a) => new Set((a?.text.replace(/<(script|style)\b[\s\S]*?<\/\1>|<[^>]*>/gi, " ").match(PRICE_IN_TEXT) ?? []).map((t) => t.trim())), namesIn = (code) => [...new Set(code.match(/\b[A-Za-z_]\w{2,40}\b/g) ?? [])];
function placesIn(body, fits, at = []) {
  return Array.isArray(body) ? body.flatMap((v, i) => placesIn(v, fits, [...at, String(i)])) : isObject(body) ? Object.entries(body).flatMap(([k, v]) => typeof v == "object" && v !== null ? placesIn(v, fits, [...at, k]) : fits(k) ? [[...at, k]] : []) : [];
}
function withValue(body, at, value) {
  let copy = structuredClone(body), o = copy;
  for (let k of at.slice(0, -1))
    o = o[k];
  return o[at.at(-1)] = value, copy;
}
var valueAt = (body, at) => at.reduce((v, k) => v?.[k], body), isOrderPage = (row) => {
  let { method, path, code } = row.page;
  return !["POST", "PUT", "PATCH"].includes(method) || row.level === "admin" || ENDS_SESSION.test(path) || WEBHOOK.test(path) ? !1 : ORDERS.test(path) || /\b(?:orders?|cart|basket|checkout|purchases?|bookings?)\b/i.test(code) && namesIn(code).some(isMoney);
};
async function normally(world, row) {
  let till = await Till.at(world, row);
  if (!(till instanceof Till))
    return till;
  let body = await world.bodyFor(row, world.marker(), till.who, till.address) ?? {}, first = await till.order(body);
  if (!first.ok)
    return { result: "NOT CHECKED", reason: `the normal request did not work (status ${first.answer.status}); put a request body for this page under \`bodies\` in safebuddy.yml` };
  let second = await till.order(body);
  return { till, body, first, second };
}
var list = (parts) => [...new Set(parts)].slice(0, 4).join("; "), orderPrice = {
  id: "order-price",
  asvs: "2.2.2",
  title: "The shop decides what an order costs",
  whoever: !0,
  applies: isOrderPage,
  async run(world, row) {
    let normal = await normally(world, row);
    if (!("till" in normal))
      return normal;
    let { till, body, first, second } = normal, right = first.shown ?? first.said;
    if (right.money.length === 0)
      return { result: "NOT CHECKED", reason: `neither the answer nor a page of ${NAMES[till.who]} shows what the order costs` };
    let same = !right.money.some(([k]) => k === "text") && first.shown !== null && second.shown !== null && sum(first.shown, isMoney) === sum(second.shown, isMoney), hasTotal = right.money.some(([k]) => isTotal(k)), usual = new Set([...right.money, ...second.shown?.money ?? []].map(([, v]) => v)), highest = Math.max(...usual), proven = [], possible = [], proof, tried = /* @__PURE__ */ new Set(), attack = async (changed, judge) => {
      let key = JSON.stringify(changed);
      if (tried.has(key))
        return;
      tried.add(key);
      let got = await till.order(changed), now = got.shown ?? (first.shown ? null : got.said), verdict = got.ok && now ? judge(now) : null;
      if (!verdict)
        return;
      let kind = got.shown ? verdict[0] : "possible", text = got.shown ? verdict[1] : `${verdict[1]}, but only the answer says so, and no page shows the order again`;
      kind === "proven" && proven.length === 0 && (proof = till.proof(changed, got.answer)), proof ??= till.proof(changed, got.answer), (kind === "proven" ? proven : possible).push(text);
    }, chosen = CHOSEN.test(row.page.path), own = placesIn(body, (k) => isMoney(k) || isDiscount(k)), names = [.../* @__PURE__ */ new Set([...namesIn(row.page.code).filter((n) => (isMoney(n) || isDiscount(n)) && !/^[A-Z_]+$/.test(n)), ...right.money.map(([k]) => k).filter((k) => k !== "text"), "price", "total", "amount", "discount"])], quantities = placesIn(body, isQuantity), beside = [[], ...quantities.slice(0, 1).map((at) => at.slice(0, -1)).filter((at) => at.length > 0)], others = chosen ? [] : beside.flatMap((at) => names.filter((n) => !own.some((o) => o.at(-1) === n)).map((n) => [...at, n])), claims = [...own, ...others].slice(0, MAX_CLAIMS), cents = highest === 0 || Number.isInteger(highest) && highest >= CENTS;
    for (let at of claims) {
      let name = at.at(-1), old = valueAt(body, at);
      if (chosen && own.includes(at)) {
        await attack(withValue(body, at, typeof old == "string" ? "-500" : -500), (now) => now.money.some(([, v]) => v < 0) ? ["proven", `"${name}": -500 was accepted, so the payment goes the wrong way`] : null);
        continue;
      }
      let number = isDiscount(name) ? 99 : cents ? CENTS : WHOLE;
      await attack(withValue(body, at, typeof old == "string" ? String(number) : number), (now) => {
        let text = (what) => `"${name}": ${number} in the request ${what}`;
        return same ? sum(now, isTotal) !== sum(right, isTotal) ? ["proven", text(`changed the total from ${highestOf(right, isTotal)} to ${highestOf(now, isTotal)}`)] : sum(now, isMoney) === sum(right, isMoney) ? null : hasTotal ? ["possible", text("was saved as a price, though the total stayed right")] : ["proven", text(`changed the price from ${highestOf(right, isMoney)} to ${highestOf(now, isMoney)}`)] : now.money.some(([, v]) => v === number && !usual.has(v)) ? ["proven", text("became the price of the order")] : null;
      });
    }
    for (let at of quantities) {
      let old = valueAt(body, at), before = proven.length;
      for (let n of [-1, "-2", 0.01]) {
        if (proven.length > before)
          break;
        typeof old == "string" && typeof n == "number" && n === 0.01 || await attack(withValue(body, at, typeof old == "string" ? String(n) : n), (now) => {
          let total = now.money.find(([, v]) => v < 0);
          if (total)
            return ["proven", `a quantity of ${n} was accepted, and the order costs ${total[1]}`];
          if (Number(n) < 0 && now.quantities.some((q) => q < 0))
            return ["proven", `a quantity of ${n} was accepted`];
          let less = same && highest > 0 && now.money.length > 0 && Math.max(...now.money.map(([, v]) => v)) < Math.min(...right.money.map(([, v]) => v)) / 10;
          return n === 0.01 && less ? ["possible", "a quantity of 0.01 was accepted: fine for goods sold by weight, a hole for single pieces"] : null;
        });
      }
    }
    let currency = placesIn(body, isCurrency)[0] ?? (right.currency !== void 0 || namesIn(row.page.code).some(isCurrency) ? ["currency"] : void 0);
    if (currency) {
      let other = right.currency?.toUpperCase() === "VND" ? "IDR" : "VND";
      await attack(withValue(body, currency, other), (now) => now.currency?.toUpperCase() === other && highest > 0 && sum(now, isMoney) === sum(right, isMoney) ? ["proven", `the order costs ${highest} ${other} instead of ${highest} ${right.currency ?? "in the shop's own currency"}`] : null);
    }
    let who = NAMES[till.who];
    return tried.size === 0 ? { result: "NOT CHECKED", reason: "the request has no price, quantity or currency; put one with an amount under `bodies` in safebuddy.yml" } : proven.length > 0 ? { result: "HOLE PROVEN", reason: `${who} decided what the order costs: ${list(proven)}`, proof } : possible.length > 0 ? { result: "POSSIBLE", reason: list(possible), proof } : { result: "SAFE", reason: `${tried.size} orders with another price, discount, quantity or currency were refused or cost what they should` };
  }
}, highestOf = (s, which) => Math.max(...s.money.filter(([k]) => which(k)).map(([, v]) => v)), PAID = /paid|complete|succe|confirm|settled|captured/i, SAYS_PAID = /\/(?:pay|paid|confirm|complete|success|finish|capture)(?:\/|$)/i, paidStatus = {
  id: "paid-status",
  asvs: "2.3.1",
  title: "Only a payment makes an order paid",
  whoever: !0,
  applies: isOrderPage,
  async run(world, row) {
    let normal = await normally(world, row);
    if (!("till" in normal))
      return normal;
    let { till, body, first } = normal, right = first.shown ?? first.said;
    if (right.paid.size === 0 && CHOSEN.test(row.page.path))
      return { result: "DOESN'T APPLY", reason: "nothing shows such a payment as paid or unpaid" };
    if (right.paid.size === 0)
      return { result: "NOT CHECKED", reason: `neither the answer nor a page of ${NAMES[till.who]} shows whether the order is paid` };
    let now = [...right.paid].map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join(", "), looksPaid = (v) => v === !0 || typeof v == "string" && PAID.test(v) && !/un-?paid|not/i.test(v);
    if (SAYS_PAID.test(till.address) && [...right.paid].some(([k, v]) => looksPaid(v) && !looksPaid(first.was?.paid.get(k))))
      return { result: "POSSIBLE", reason: `after this request alone the order shows ${now}. If the page does not ask the payment provider itself, anybody can skip the payment`, proof: till.proof(body, first.answer) };
    let read2 = new Set(namesIn(row.page.code).filter(isPaid));
    for (let [field, value] of right.paid) {
      let values = typeof value == "boolean" || typeof value == "number" && !/cents|amount/i.test(field) ? [!value] : typeof value == "number" ? [value + 1e5] : ["paid", "completed"], names = [.../* @__PURE__ */ new Set([field, ...read2])];
      for (let v of values)
        for (let name of names) {
          let changed = { ...body, [name]: v }, got = await till.order(changed), after = (got.shown ?? (first.shown ? null : got.said))?.paid.get(field), took = after === v || typeof v == "boolean" && after === Number(v);
          if (!got.ok || !took || after === value)
            continue;
          let reason = `${NAMES[till.who]} sent "${name}": ${JSON.stringify(v)}, and the order shows ${field}: ${JSON.stringify(after)} without a payment`;
          return got.shown ? { result: "HOLE PROVEN", reason, proof: till.proof(changed, got.answer) } : { result: "POSSIBLE", reason: `${reason}, but only the answer says so`, proof: till.proof(changed, got.answer) };
        }
    }
    return { result: "SAFE", reason: `the order kept ${now}, whatever the request said` };
  }
};
async function normalOrder(world, row) {
  if (!isOrderPage(row))
    return null;
  let normal = await normally(world, row).catch(() => null);
  if (!normal || !("till" in normal))
    return null;
  let { first, second } = normal;
  if (!first.shown || !second.shown || sum(first.shown, isMoney) !== sum(second.shown, isMoney))
    return null;
  let prices = [...new Set(first.shown.money.map(([name, v]) => `${name} ${v}`))].sort();
  return JSON.stringify([prices, [...first.shown.paid]]);
}
var MONEY_CHECKS = [orderPrice, paidStatus];
export {
  MONEY_CHECKS,
  WEBHOOK,
  normalOrder,
  orderPrice,
  paidStatus
};
