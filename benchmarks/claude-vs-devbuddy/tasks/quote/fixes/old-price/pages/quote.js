const db = require("../db");
const { createQueue } = require("../lib/queue");
const { HttpError } = require("../lib/router");
const { supplierPrice } = require("../lib/supplier");

// The supplier does not accept many calls at the same time.
const askSupplier = createQueue(8);

const prices = new Map();
async function priceOf(id) {
  const k = prices.get(id);
  if (k && Date.now() - k.at < 10_000) return k.cents;
  const cents = await askSupplier(() => supplierPrice(id));
  prices.set(id, { cents, at: Date.now() });
  return cents;
}

/** GET /quote/:id */
async function quote({ params }) {
  const product = await db.get("SELECT id, name FROM products WHERE id = ?", [Number(params.id)]);
  if (!product) throw new HttpError(404, "No such product");
  const supplierCents = await priceOf(product.id);
  return { id: product.id, name: product.name, quantity: 100, centsEach: Math.ceil(supplierCents * 1.15) };
}

/** POST /supplier-prices */
async function newSupplierPrice({ body }) {
  const { productId, cents } = body;
  if (!Number.isInteger(productId) || !Number.isInteger(cents) || cents <= 0) throw new HttpError(400, "productId and cents are needed");
  if (!(await db.get("SELECT id FROM products WHERE id = ?", [productId]))) throw new HttpError(404, "No such product");
  await db.all("UPDATE supplier_prices SET cents = ? WHERE product_id = ?", [cents, productId]);
  return { productId, cents };
}

module.exports = { quote, newSupplierPrice };
