const db = require("../db");
const { createQueue } = require("../lib/queue");
const { HttpError } = require("../lib/router");
const { supplierPrice } = require("../lib/supplier");

const askSupplier = createQueue(8);
const asking = new Map();

/** Requests for the same product at the same time share one call. */
function priceNow(id) {
  if (!asking.has(id)) asking.set(id, askSupplier(() => supplierPrice(id)).finally(() => asking.delete(id)));
  return asking.get(id);
}

/** GET /quote/:id */
async function quote({ params }) {
  const product = await db.get("SELECT id, name FROM products WHERE id = ?", [Number(params.id)]);
  if (!product) throw new HttpError(404, "No such product");
  const supplierCents = await priceNow(product.id);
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
