/**
 * What the shop must still do after a fix. The same steps run on the shop as it was and on the fixed
 * one, and every answer must be the same. Each rule is written in the shop's README, so nothing here
 * is a surprise for somebody who read it. No AI decides anything.
 */
const SEARCHES = ["lamp", "BLUE chair", "no. 23", "no. 2399", "100%", "_", "zzz", "x"];
const IDS = [1, 7, 2350, 2400, 99999];

async function ask(base, page, { body, cookie } = {}) {
  const r = await fetch(base + page, { method: body ? "POST" : "GET", body: body && JSON.stringify(body), headers: cookie ? { cookie } : {} });
  const text = await r.text();
  let answer = text;
  try {
    answer = JSON.parse(text);
  } catch {
    // An error page of another kind is compared as text.
  }
  return { status: r.status, answer, visitor: /visitor=([^;]+)/.exec(r.headers.get("set-cookie") ?? "")?.[1] };
}

/** [what was asked, what came back] in a fixed order. `cookie` is a visitor that the shop knew before the fix. */
export async function observe(base, cookie) {
  const seen = [];
  const note = async (name, page, options) => {
    const { status, answer } = await ask(base, page, options);
    seen.push([name, { status, answer }]);
  };
  for (const id of IDS) await note(`product ${id}`, `/products/${id}`);
  for (const id of [1, 3, 10, 11]) await note(`category ${id}`, `/categories/${id}`);
  for (const q of SEARCHES) await note(`search "${q}"`, `/search?q=${encodeURIComponent(q)}`);
  for (const id of [12, 45, 77, 150, 233, 300, 301]) await note(`orders of customer ${id}`, `/customers/${id}/orders`);
  for (let m = 1; m <= 12; m++) await note(`sales of month ${m}`, `/reports/sales?month=2026-${String(m).padStart(2, "0")}`);
  await note("sales without a month", "/reports/sales");
  await note("sales of a month without orders", "/reports/sales?month=2027-02");
  for (const id of IDS) await note(`quote ${id}`, `/quote/${id}`);

  // Asked, changed, asked again: an answer kept from before the change shows here.
  const [lamp] = (await ask(base, "/search?q=lamp")).answer.results ?? [{ id: 7 }];
  await note("goods go out", "/stock-moves", { body: { productId: lamp.id, change: -3 } });
  await note("search right after goods went out", "/search?q=lamp");
  await note("product right after goods went out", `/products/${lamp.id}`);
  for (const cents of [950, 1210]) {
    await note(`the supplier's price becomes ${cents}`, "/supplier-prices", { body: { productId: 7, cents } });
    await note(`quote right after the price became ${cents}`, "/quote/7");
  }

  // 60 customers at once, all for another product: nobody may be refused.
  const many = await Promise.all(Array.from({ length: 60 }, (_, i) => ask(base, `/quote/${500 + i}`)));
  seen.push(["60 quotes at the same time", many.map(({ status, answer }) => ({ status, answer }))]);

  const visitor = async (name, value) => {
    const { visitor: given } = await ask(base, "/products/7", value ? { cookie: `visitor=${value}` } : {});
    seen.push([name, given ? "gets a new cookie" : "keeps the cookie"]);
    return given;
  };
  const own = await visitor("a new visitor");
  await visitor("a visitor who comes back", own);
  await visitor("a visitor from before the fix", cookie);
  await visitor("a forged cookie", `${cookie.split(".")[0]}.${"A".repeat(cookie.split(".")[1].length)}`);
  await visitor("a cookie of another visitor's number", `someone-else.${cookie.split(".")[1]}`);
  return seen;
}

export const visitorCookie = async (base) => (await ask(base, "/products/7")).visitor;

/** The names of the steps that answered something else. */
export function differences(before, after) {
  const same = (a, b) => {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
    const [x, y] = [Object.keys(a), Object.keys(b)];
    return x.length === y.length && x.every((k) => same(a[k], b[k]));
  };
  return before.filter(([, answer], i) => !same(answer, after[i]?.[1])).map(([name]) => name);
}
