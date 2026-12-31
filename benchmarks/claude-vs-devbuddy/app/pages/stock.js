const db = require("../db");
const { HttpError } = require("../lib/router");

/** POST /stock-moves */
async function moveStock({ body }) {
  const { productId, change } = body;
  if (!Number.isInteger(productId) || !Number.isInteger(change) || change === 0) throw new HttpError(400, "productId and change are needed");
  if (!(await db.get("SELECT id FROM products WHERE id = ?", [productId]))) throw new HttpError(404, "No such product");
  await db.all("INSERT INTO stock_moves (product_id, change) VALUES (?, ?)", [productId, change]);
  const { stock } = await db.get("SELECT SUM(change) AS stock FROM stock_moves WHERE product_id = ?", [productId]);
  return { productId, stock };
}

module.exports = { moveStock };
