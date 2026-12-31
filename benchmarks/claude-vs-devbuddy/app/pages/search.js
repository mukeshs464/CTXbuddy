const db = require("../db");
const { HttpError } = require("../lib/router");

/** GET /search?q= */
async function search({ query }) {
  const q = (query.q ?? "").trim().toLowerCase();
  if (q.length < 2) throw new HttpError(400, "Search for at least 2 letters");
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const results = await db.all(
    `SELECT p.id, p.name, p.cents, (SELECT COALESCE(SUM(change), 0) FROM stock_moves WHERE product_id = p.id) AS stock
     FROM products p WHERE p.name LIKE ? ESCAPE '\\' ORDER BY p.name, p.id LIMIT 40`,
    [like]
  );
  return { q, results };
}

module.exports = { search };
