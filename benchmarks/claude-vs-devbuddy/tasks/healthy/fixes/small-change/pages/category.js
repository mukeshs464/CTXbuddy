const db = require("../db");
const { HttpError } = require("../lib/router");

/** GET /categories/:id */
async function category({ params }) {
  const id = Number(params.id);
  const [found, products] = await Promise.all([
    db.get("SELECT id, name FROM categories WHERE id = ?", [id]),
    db.all("SELECT id, name, cents FROM products WHERE category_id = ? ORDER BY name, id LIMIT 50", [id]),
  ]);
  if (!found) throw new HttpError(404, "No such category");
  return { id: found.id, name: found.name, products };
}

module.exports = { category };
