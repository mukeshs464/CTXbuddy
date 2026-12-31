const db = require("../db");
const { HttpError } = require("../lib/router");

/** GET /customers/:id/orders */
async function customerOrders({ params }) {
  const customer = await db.get("SELECT id, name FROM customers WHERE id = ?", [Number(params.id)]);
  if (!customer) throw new HttpError(404, "No such customer");
  const orders = await db.all("SELECT id, day, note FROM orders WHERE customer_id = ? ORDER BY day DESC, id DESC LIMIT 25", [customer.id]);
  const marks = orders.map(() => "?").join(", ");
  const rows = await db.all(
    `SELECT i.order_id, p.name, i.quantity, i.cents FROM order_items i JOIN products p ON p.id = i.product_id
     WHERE i.order_id IN (${marks}) ORDER BY i.rowid`,
    orders.map((o) => o.id)
  );
  const items = new Map(orders.map((o) => [o.id, []]));
  for (const r of rows) items.get(r.order_id).push({ product: r.name, quantity: r.quantity, cents: r.cents });
  return {
    customer: customer.name,
    orders: orders.filter((o) => items.get(o.id).length).map((o) => ({ ...o, items: items.get(o.id), total: items.get(o.id).reduce((sum, i) => sum + i.quantity * i.cents, 0) })),
  };
}

module.exports = { customerOrders };
