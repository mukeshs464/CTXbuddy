const db = require("../db");
const { HttpError } = require("../lib/router");

async function itemsOf(order) {
  const items = [];
  for (const row of await db.all("SELECT product_id, quantity, cents FROM order_items WHERE order_id = ? ORDER BY rowid", [order.id])) {
    const product = await db.get("SELECT name FROM products WHERE id = ?", [row.product_id]);
    items.push({ product: product.name, quantity: row.quantity, cents: row.cents });
  }
  return items;
}

/** GET /customers/:id/orders */
async function customerOrders({ params }) {
  const customer = await db.get("SELECT id, name FROM customers WHERE id = ?", [Number(params.id)]);
  if (!customer) throw new HttpError(404, "No such customer");
  const orders = await db.all("SELECT id, day, note FROM orders WHERE customer_id = ? ORDER BY day DESC, id DESC LIMIT 25", [customer.id]);
  const list = [];
  for (const order of orders) {
    const items = await itemsOf(order);
    list.push({ ...order, items, total: items.reduce((sum, i) => sum + i.quantity * i.cents, 0) });
  }
  return { customer: customer.name, orders: list };
}

module.exports = { customerOrders };
