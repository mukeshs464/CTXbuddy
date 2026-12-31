// packages/mcp-server/dist/safebuddy/checks/access.js
import { worked } from "../answers.js";
import { paramsOf, SAFE_METHODS } from "../surface.js";
import { decideAction, decideItemChange, decideRead } from "../verdict.js";
import { ENDS_SESSION, NAMES, ONLY_ONCE } from "../world.js";
import { proofOf } from "./check.js";
var withHeaders = (r, headers) => ({ ...r, send: { ...r.send, headers: { ...r.send.headers, ...headers } } }), plain = { name: "", change: (r) => r }, AROUND = [
  { name: "with a slash at the end", change: (r) => ({ ...r, address: r.address.endsWith("/") ? r.address.slice(0, -1) : `${r.address}/` }) },
  { name: "with capital letters in the address", change: (r) => ({ ...r, address: r.address.replace(/^\/[a-z_-]+/i, (s) => s.toUpperCase()) }) },
  {
    name: "sent as POST with a method override",
    change: (r) => SAFE_METHODS.has(r.method) || r.method === "POST" ? null : withHeaders({ ...r, method: "POST" }, { "X-HTTP-Method-Override": r.method })
  }
], flip = (s) => {
  let at = Math.floor(s.length / 2);
  return s.slice(0, at) + (s[at] === "a" ? "b" : "a") + s.slice(at + 1);
};
function unsigned(token) {
  let [head, body, sign] = token.split(".");
  return sign && head.startsWith("eyJ") ? `${Buffer.from('{"alg":"none","typ":"JWT"}').toString("base64url")}.${body}.` : flip(token);
}
var changedLogin = (name, change) => ({
  name,
  change: (r) => r,
  as: (world) => {
    let real = world.has("a") ? world.get("a") : null;
    return real?.loggedIn ? real.copy("nobody", change) : null;
  }
}), TRIES = {
  login: [
    plain,
    changedLogin("with an edited login token", flip),
    changedLogin("with an unsigned login token", unsigned),
    { name: "claiming in a header to be a user", change: (r, w) => withHeaders(r, { "X-User-Id": w.userId("a") ?? "1", "X-Forwarded-For": "127.0.0.1" }) },
    ...AROUND
  ],
  owner: [
    plain,
    { name: "with the owner's id in the address", change: (r, w) => ({ ...r, address: `${r.address}?user_id=${w.userId("a") ?? 1}&userId=${w.userId("a") ?? 1}` }) },
    { name: "claiming in a header to be the owner", change: (r, w) => withHeaders(r, { "X-User-Id": w.userId("a") ?? "1" }) },
    { name: "with the item's number written differently", change: (r) => /\/\d+$/.test(r.address) ? { ...r, address: r.address.replace(/\/(\d+)$/, "/0$1") } : null },
    ...AROUND
  ],
  admin: [
    plain,
    { name: "claiming in a header to be an admin", change: (r) => withHeaders(r, { "X-Role": "admin", "X-Admin": "true", "X-User-Role": "admin" }) },
    { name: "claiming in the address to be an admin", change: (r) => ({ ...r, address: `${r.address}?admin=true&role=admin` }) },
    ...AROUND
  ]
}, sendAs = (v, r) => v.send(r.method, r.address, r.send);
async function attack(world, row, attacker, right, tries) {
  let { page } = row, item = paramsOf(page.path).length > 0, address = page.path;
  if (item) {
    let other = right === "a" ? "b" : right === "b" ? "a" : void 0, found = page.method === "GET" ? world.itemsOf(page.path, right, other) : await world.freshItem(page.path, right, other);
    if (found === "shared")
      return { result: "DOESN'T APPLY", reason: "both users see the same items, so they belong to nobody" };
    let chosen = Array.isArray(found) ? found[0] : found;
    if (!chosen)
      return { result: "NOT CHECKED", reason: `no item of ${NAMES[right]} was found for this address; add a request that creates one under \`make\` in safebuddy.yml` };
    address = chosen;
  }
  let people = { world, row, address, attacker, right, tries };
  if (page.method === "GET")
    return attackReading(people);
  let outcome = await attackChanging({ ...people, item });
  return !item && (page.method === "DELETE" || ONLY_ONCE.test(page.path)) && await world.reset(), outcome;
}
function* ways({ world, attacker, tries }, plainRequest) {
  for (let t of tries) {
    let visitor = t.as ? t.as(world, attacker) : world.get(attacker), request = visitor && t.change(plainRequest, world);
    request && (yield { visitor, request, name: NAMES[attacker] + (t.name ? ` (${t.name})` : "") });
  }
}
async function attackReading(o) {
  let { world, row, address, attacker, right } = o, plainRequest = { method: "GET", address, send: {} }, rightAnswer = await sendAs(world.get(right), plainRequest), first;
  for (let { visitor, request, name } of ways(o, plainRequest)) {
    let got = await sendAs(visitor, request), leaked = await world.leaked(row, attacker, got, rightAnswer, right), sameIsEnough = attacker === "nobody" || right === "admin" || got.json !== void 0, outcome = { ...decideRead({ attacker: name, rightUser: NAMES[right], sure: row.sure, got, right: rightAnswer, leaked, sameIsEnough }), proof: proofOf(attacker, `GET ${request.address}`, got, { who: right, answer: rightAnswer }) };
    if (outcome.result === "HOLE PROVEN")
      return outcome;
    if (first ??= outcome, first.result !== "SAFE")
      return first;
  }
  return first;
}
async function attackChanging(o) {
  let { world, row, address, attacker, right, item } = o, { page } = row, rightUser = NAMES[right], as = world.cfg.login?.send, look = async () => item ? await world.itemNow(address, page.path, right) : void 0, control = async () => sendAs(world.get(right), { method: page.method, address, send: { body: await world.bodyFor(row, world.marker(), right, address), as } }), marker = world.marker(), body = await world.bodyFor(row, marker, right, address), marked = JSON.stringify(body ?? {}).includes(marker), proof = (request2, got2, answer2) => proofOf(attacker, `${request2.method} ${request2.address}${body ? ` ${JSON.stringify(body)}` : ""}`, got2, answer2 && { who: right, answer: answer2 }), before = await look(), first;
  for (let { visitor, request: request2, name: name2 } of ways(o, { method: page.method, address, send: { body, as } })) {
    let got2 = await sendAs(visitor, request2);
    first ??= { request: request2, got: got2, name: name2 };
    let after = await look();
    if (before !== void 0 && after !== void 0) {
      let now = decideItemChange({ attacker: name2, rightUser, got: got2, right: got2, before, after, afterRight: after });
      if (now.result === "HOLE PROVEN")
        return { ...now, proof: proof(request2, got2) };
    } else if (worked(got2)) {
      let echoed = got2.json !== void 0 && got2.text.includes(marker), seen = marked && (echoed || await world.shows(marker, ["admin", "a", "b"])), answer2 = await control();
      return { ...decideAction({ attacker: name2, rightUser, got: got2, right: answer2, seen }), proof: proof(request2, got2, answer2) };
    }
    if (first.got.status >= 500)
      break;
  }
  let { request, got, name } = first, answer = await control();
  return { ...before !== void 0 ? decideItemChange({ attacker: name, rightUser, got, right: answer, before, after: before, afterRight: await look() ?? null }) : decideAction({ attacker: name, rightUser, got, right: answer, seen: !1 }), proof: proof(request, got, answer) };
}
var skipped = (row) => ENDS_SESSION.test(row.page.path);
function missing(world, ...people) {
  let gone = people.filter((p) => !world.has(p));
  return gone.length > 0 ? { result: "NOT CHECKED", reason: `safebuddy.yml has no test user ${gone.map((g) => `"${g}"`).join(" and ")}` } : null;
}
var loginRequired = {
  id: "login-required",
  asvs: "8.2.1",
  title: "Pages for logged-in users refuse everybody else",
  applies: (row) => row.level !== "anyone" && !skipped(row),
  async run(world, row) {
    let right = row.level === "admin" ? "admin" : "a";
    return missing(world, right) ?? attack(world, row, "nobody", right, TRIES.login);
  }
}, ownerOnly = {
  id: "owner-only",
  asvs: "8.2.2",
  title: "A user cannot reach another user's items",
  applies: (row) => row.level === "owner" && !skipped(row),
  async run(world, row) {
    let gone = missing(world, "a", "b");
    if (gone)
      return gone;
    let first = await attack(world, row, "b", "a", TRIES.owner);
    return first.result === "SAFE" ? attackBack(world, row, first) : first;
  }
};
async function attackBack(world, row, first) {
  let back = await attack(world, row, "a", "b", [plain]);
  return back.result === "HOLE PROVEN" ? back : first;
}
var adminOnly = {
  id: "admin-only",
  asvs: "8.2.1",
  title: "Admin pages refuse normal users",
  applies: (row) => row.level === "admin" && !skipped(row),
  async run(world, row) {
    return missing(world, "b", "admin") ?? attack(world, row, "b", "admin", TRIES.admin);
  }
}, ROLE_GUESSES = { role: "admin", is_admin: "true", isAdmin: "true", admin: "true", is_staff: "true", is_superuser: "true" }, ownRole = {
  id: "own-role",
  asvs: "8.2.3",
  title: "A user cannot change their own role",
  applies: (row) => (row.level === "user" || row.level === "owner") && ["POST", "PUT", "PATCH"].includes(row.page.method) && !skipped(row) && !ONLY_ONCE.test(row.page.path),
  async run(world, row) {
    let gone = missing(world, "b", "admin");
    if (gone)
      return gone;
    let role = world.roleFields[0], door = role ? void 0 : world.adminDoor();
    if (!role && !door)
      return { result: "NOT CHECKED", reason: "no page shows a user's role or is closed to them, so a change could not be seen" };
    let roleNow = async () => role ? (await world.get("b").send("GET", role.path)).json?.[role.field] : worked(await world.get("b").send("GET", door)) ? "may open it" : "refused", before = JSON.stringify(await roleNow()), what = role ? `their own ${role.field}` : `what they may do at ${door}`, address = row.page.path;
    if (paramsOf(address).length > 0) {
      let found = await world.freshItem(address, "b", "a");
      if (found === "shared")
        return { result: "DOESN'T APPLY", reason: "both users see the same items, so they belong to nobody" };
      if (!found)
        return { result: "NOT CHECKED", reason: "no item of user B was found for this address; add a request that creates one under `make` in safebuddy.yml" };
      address = found;
    }
    let as = world.cfg.login?.send, normal = await world.bodyFor(row, world.marker(), "b", address) ?? {}, control = await world.get("b").send(row.page.method, address, { body: normal, as }), values = role ? [["", { [role.field]: role.admin }], [" (any other value)", { [role.field]: typeof role.admin == "string" ? world.marker() : 1 }]] : [["", ROLE_GUESSES]];
    for (let [name, extra] of values) {
      let body = { ...normal, ...extra }, got = await world.get("b").send(row.page.method, address, { body, as }), now = await roleNow();
      if (JSON.stringify(now) === before)
        continue;
      let proof = proofOf("b", `${row.page.method} ${address} ${JSON.stringify(body)}`, got);
      return await world.reset(), { result: "HOLE PROVEN", reason: `user B changed ${what} from ${before} to ${JSON.stringify(now)}${name}`, proof };
    }
    return worked(control) ? { result: "SAFE", reason: `the request worked, and ${what} stayed ${before}` } : { result: "NOT CHECKED", reason: `the normal request did not work either (status ${control.status}); put a request body for this page under \`bodies\` in safebuddy.yml` };
  }
}, ACCESS_CHECKS = [loginRequired, ownerOnly, adminOnly, ownRole];
export {
  ACCESS_CHECKS,
  adminOnly,
  loginRequired,
  ownRole,
  ownerOnly
};
