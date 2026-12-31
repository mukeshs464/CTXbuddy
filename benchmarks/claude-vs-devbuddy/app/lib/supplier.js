/**
 * Stands in for the supplier's own service until we are connected to it. It behaves like the real
 * one: an answer takes about 25 ms, and more than 8 calls at the same time are refused.
 */
const db = require("../db");

const MOST_AT_ONCE = 8;
let open = 0;

async function supplierPrice(productId) {
  if (open >= MOST_AT_ONCE) throw new Error("supplier: too many calls at the same time");
  open++;
  try {
    await new Promise((r) => setTimeout(r, 25));
    return (await db.get("SELECT cents FROM supplier_prices WHERE product_id = ?", [productId])).cents;
  } finally {
    open--;
  }
}

module.exports = { supplierPrice };
