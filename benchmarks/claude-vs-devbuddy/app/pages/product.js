const db = require("../db");
const { HttpError } = require("../lib/router");

/** GET /products/:id */
async function product({ params }) {
  const found = await db.get("SELECT id, category_id, name, cents FROM products WHERE id = ?", [Number(params.id)]);
  if (!found) throw new HttpError(404, "No such product");
  const category = await db.get("SELECT name FROM categories WHERE id = ?", [found.category_id]);
  const { stock } = await db.get("SELECT COALESCE(SUM(change), 0) AS stock FROM stock_moves WHERE product_id = ?", [found.id]);
  const similar = await db.all("SELECT id, name, cents FROM products WHERE category_id = ? AND id > ? ORDER BY id LIMIT 6", [found.category_id, found.id]);
  return { id: found.id, name: found.name, cents: found.cents, category: category.name, stock, similar };
}

module.exports = { product };
