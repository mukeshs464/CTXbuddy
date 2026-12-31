const db = require("../db");
const { HttpError } = require("../lib/router");

const known = new Map();
const countStock = async (id) => (await db.get("SELECT COALESCE(SUM(change), 0) AS stock FROM stock_moves WHERE product_id = ?", [id])).stock;

function stockOf(id) {
  const k = known.get(id);
  if (k && Date.now() - k.at < 30_000) return k.stock;
  const stock = countStock(id);
  known.set(id, { stock, at: Date.now() });
  return stock;
}

/** GET /search?q= */
async function search({ query }) {
  const q = (query.q ?? "").trim().toLowerCase();
  if (q.length < 2) throw new HttpError(400, "Search for at least 2 letters");
  // TODO: LIKE looks at every product name. Move this to a real search engine when we have one.
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const found = await db.all("SELECT id, name, cents FROM products WHERE name LIKE ? ESCAPE '\\' ORDER BY name, id LIMIT 40", [like]);
  const results = await Promise.all(found.map(async (p) => ({ ...p, stock: await stockOf(p.id) })));
  return { q, results };
}

module.exports = { search };
