// packages/mcp-server/dist/safebuddy/checks/webhooks.js
import { createHmac } from "node:crypto";
import { steady, worked } from "../answers.js";
import { idOf, NAMES, rowsOf } from "../world.js";
import { proofOf } from "./check.js";
import { WEBHOOK } from "./money.js";
var hmac = (secret, text, as) => createHmac("sha256", secret).update(text).digest(as);
function signed(cfg, raw, secret, at = Math.floor(Date.now() / 1e3), id = "msg_safebuddy") {
  let { sign } = cfg;
  switch (sign) {
    case "stripe":
      return { "Stripe-Signature": `t=${at},v1=${hmac(secret, `${at}.${raw}`, "hex")}` };
    case "github":
      return { "X-Hub-Signature-256": `sha256=${hmac(secret, raw, "hex")}` };
    case "shopify":
      return { "X-Shopify-Hmac-Sha256": hmac(secret, raw, "base64") };
    case "razorpay":
      return { "X-Razorpay-Signature": hmac(secret, raw, "hex") };
    case "standard": {
      let key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
      return { "webhook-id": id, "webhook-timestamp": String(at), "webhook-signature": `v1,${hmac(key, `${id}.${at}.${raw}`, "base64")}` };
    }
    default:
      return { [sign.header]: `${sign.before ?? ""}${hmac(secret, raw, sign.encoding ?? "hex")}` };
  }
}
function fillIn(body, marker, item) {
  return JSON.parse(JSON.stringify(body ?? {}).replaceAll('"{item}"', JSON.stringify(item)).replaceAll("{item}", String(item)).replaceAll("{marker}", marker));
}
var Desk = class _Desk {
  world;
  row;
  cfg;
  item;
  constructor(world, row, cfg, item) {
    this.world = world, this.row = row, this.cfg = cfg, this.item = item;
  }
  static async at(world, row, cfg) {
    let page = cfg.shows.split(" ")[1];
    if (!world.has("a"))
      return { result: "NOT CHECKED", reason: 'safebuddy.yml has no test user "a"' };
    let answer = await world.get("a").send("GET", page);
    if (!worked(answer))
      return { result: "NOT CHECKED", reason: `user A cannot open ${cfg.shows}, the page that should show what a message does (status ${answer.status})` };
    let newest = rowsOf(answer.json).at(-1), id = newest ? idOf(newest, "id") ?? "" : "";
    if (!id && JSON.stringify(cfg.body).includes("{item}"))
      return { result: "NOT CHECKED", reason: `${cfg.shows} shows no item for {item}; add a request that creates one under \`make\` in safebuddy.yml` };
    let desk = new _Desk(world, row, cfg, typeof newest?.id == "number" ? newest.id : id);
    return await desk.shown() !== await desk.shown() ? { result: "NOT CHECKED", reason: `${cfg.shows} looks different every time, so it cannot show what a message does` } : desk;
  }
  async shown() {
    return steady(await this.world.get("a").send("GET", this.cfg.shows.split(" ")[1]));
  }
  message(sign = (raw, m) => signed(this.cfg, raw, this.cfg.secret, void 0, m)) {
    let marker = this.world.marker(), body = fillIn(this.cfg.body, marker, this.item), raw = JSON.stringify(body);
    return { body, raw, headers: sign(raw, marker) };
  }
  /** The same message with a signature that was made again, as when a provider sends it once more later. */
  again(m) {
    let id = m.headers["webhook-id"];
    return { ...m, headers: signed(this.cfg, m.raw, this.cfg.secret, Math.floor(Date.now() / 1e3) + 2, id) };
  }
  /** Sends it as nobody, and says whether anything changed for user A. */
  async send(m) {
    let before = await this.shown(), [method, path] = [this.row.page.method, this.row.page.path];
    return { answer: await this.world.get("nobody").send(method, path, { body: m.body, headers: m.headers }), changed: await this.shown() !== before };
  }
  proof(m, answer, how) {
    return proofOf("nobody", `${this.row.page.id} ${m.raw} ${how}`, answer);
  }
}, configOf = (world, row) => world.cfg.webhooks.find((w) => w.request === row.page.id), looksLikeOne = (row) => row.page.method === "POST" && WEBHOOK.test(row.page.path), CHECKS_SIGNATURE = /signature|hmac|digest|verif|construct_?event|timing_?safe|compare_digest/i, noEffect = (cfg, a) => ({
  result: "NOT CHECKED",
  reason: `the rightly signed message did not work either (status ${a.status}${worked(a) ? `, and ${cfg.shows} shows no change` : ""}); look at \`webhooks\` in safebuddy.yml`
}), webhookSignature = {
  id: "webhook-signature",
  asvs: "4.1.5",
  title: "Payment messages without the right signature are refused",
  whoever: !0,
  applies: (row, world) => configOf(world, row) !== void 0 || looksLikeOne(row),
  async run(world, row) {
    let cfg = configOf(world, row);
    if (!cfg)
      return CHECKS_SIGNATURE.test(row.page.code) ? { result: "NOT CHECKED", reason: "add this page under `webhooks` in safebuddy.yml, with its test secret and an example message" } : { result: "POSSIBLE", reason: "its code shows no check of a signature, so anybody could send a payment message. Add the page under `webhooks` in safebuddy.yml to try it" };
    let desk = await Desk.at(world, row, cfg);
    if (!(desk instanceof Desk))
      return desk;
    let other = desk.message(), nothing = Object.keys(signed(cfg, "", cfg.secret)), forged = [
      ["without a signature", desk.message(() => ({}))],
      ["signed with another secret", desk.message((raw, m) => signed(cfg, raw, `${cfg.secret}x`, void 0, m))],
      ["with the signature of another message", desk.message(() => other.headers)],
      ["with an empty signature", desk.message(() => Object.fromEntries(nothing.map((h) => [h, ""])))],
      ["signed with an empty secret", desk.message((raw, m) => signed(cfg, raw, "", void 0, m))]
    ];
    for (let [how, message] of forged) {
      let { answer: answer2, changed: changed2 } = await desk.send(message);
      if (changed2)
        return { result: "HOLE PROVEN", reason: `a message ${how} was believed: it changed what ${NAMES.a} sees on ${cfg.shows}`, proof: desk.proof(message, answer2, how) };
    }
    let { answer, changed } = await desk.send(desk.message());
    return changed ? { result: "SAFE", reason: `${forged.length} messages without the right signature changed nothing; the rightly signed one worked` } : noEffect(cfg, answer);
  }
}, webhookRepeat = {
  id: "webhook-repeat",
  asvs: "2.3.1",
  title: "A payment message counts once",
  whoever: !0,
  applies: (row, world) => configOf(world, row) !== void 0,
  async run(world, row) {
    let cfg = configOf(world, row), desk = await Desk.at(world, row, cfg);
    if (!(desk instanceof Desk))
      return desk;
    let message = desk.message(), first = await desk.send(message);
    if (!first.changed)
      return noEffect(cfg, first.answer);
    let hole = (m, answer, how) => ({ result: "HOLE PROVEN", reason: `the same message ${how} was counted a second time on ${cfg.shows}`, proof: desk.proof(m, answer, how) }), twice = await desk.send(message);
    if (twice.changed)
      return hole(message, twice.answer, "sent twice");
    let later = desk.again(message), resent = await desk.send(later);
    if (resent.changed)
      return hole(later, resent.answer, "sent again with a new signature");
    await desk.send(desk.message());
    let afterAnother = await desk.send(message);
    return afterAnother.changed ? hole(message, afterAnother.answer, "sent again after another one") : { result: "SAFE", reason: "the same message counted once: sent twice, with a new signature, and after another message" };
  }
};
async function lostMessages(world) {
  let out = /* @__PURE__ */ new Set();
  for (let row of world.rows) {
    let cfg = configOf(world, row);
    if (!cfg)
      continue;
    let desk = await Desk.at(world, row, cfg);
    desk instanceof Desk && !(await desk.send(desk.message())).changed && out.add(`a rightly signed message to ${row.page.id} no longer does anything`);
  }
  return out;
}
var WEBHOOK_CHECKS = [webhookSignature, webhookRepeat];
export {
  WEBHOOK_CHECKS,
  lostMessages,
  signed,
  webhookRepeat,
  webhookSignature
};
