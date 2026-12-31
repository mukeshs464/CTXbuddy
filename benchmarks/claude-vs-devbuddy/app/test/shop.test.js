const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const { after, before, test } = require("node:test");

let shop;
let base;

const freePort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

before(async () => {
  const port = await freePort();
  base = `http://localhost:${port}`;
  shop = spawn(process.execPath, ["--no-warnings", path.join(__dirname, "..", "server.js")], { env: { ...process.env, PORT: String(port) }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((resolve, reject) => {
    shop.stdout.once("data", resolve);
    shop.once("exit", () => reject(new Error("the shop did not start")));
  });
});
after(() => shop.kill());

const get = async (page) => {
  const r = await fetch(base + page);
  return { status: r.status, body: await r.json() };
};
const post = async (page, body) => {
  const r = await fetch(base + page, { method: "POST", body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};

test("a product with its stock and similar products", async () => {
  const { status, body } = await get("/products/7");
  assert.equal(status, 200);
  assert.equal(body.id, 7);
  assert.equal(body.similar.length, 6);
  assert.equal((await get("/products/99999")).status, 404);
});

test("a category lists its products by name", async () => {
  const { body } = await get("/categories/3");
  assert.equal(body.products.length, 50);
  assert.deepEqual(body.products.map((p) => p.name), body.products.map((p) => p.name).sort());
});

test("search finds products by name", async () => {
  const { body } = await get("/search?q=lamp");
  assert.equal(body.results.length, 40);
  assert.ok(body.results.every((r) => r.name.includes("lamp") && Number.isInteger(r.stock)));
  assert.equal((await get("/search?q=a")).status, 400);
});

test("a customer's orders, the newest first", async () => {
  const { body } = await get("/customers/12/orders");
  assert.equal(body.customer, "Customer 12");
  assert.ok(body.orders.length > 0);
  assert.ok(body.orders.every((o, i) => i === 0 || o.day <= body.orders[i - 1].day));
});

test("the sales of a month", async () => {
  const { body } = await get("/reports/sales?month=2026-03");
  assert.equal(body.days.length, 31);
  assert.equal(body.best.length, 20);
  assert.equal(body.total, body.days.reduce((sum, d) => sum + d.cents, 0));
});

test("a quote is made from the supplier's price", async () => {
  await post("/supplier-prices", { productId: 7, cents: 1000 });
  assert.equal((await get("/quote/7")).body.centsEach, 1150);
});

test("goods that come in are added to the stock", async () => {
  const { body } = await get("/products/8");
  assert.equal((await post("/stock-moves", { productId: 8, change: 5 })).body.stock, body.stock + 5);
});
