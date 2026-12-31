const db = require("../db");
const { HttpError } = require("../lib/router");

const BEST = 20;

const linesOf = (day) =>
  db.all(
    `SELECT o.id AS order_id, i.product_id, p.name, i.quantity, i.cents FROM orders o
     LEFT JOIN order_items i ON i.order_id = o.id LEFT JOIN products p ON p.id = i.product_id WHERE date(o.day) = ?`,
    [day]
  );

const worth = (lines) => lines.reduce((sum, l) => sum + l.quantity * l.cents, 0);

function addSale(products, { product_id: id, name, quantity, cents }) {
  const known = products.some((p) => p.id === id) ? products : [...products, { id, name, sold: 0, cents: 0 }];
  return known.map((p) => (p.id === id ? { ...p, sold: p.sold + quantity, cents: p.cents + quantity * cents } : p));
}

function bestProducts(lines) {
  return lines.reduce(addSale, []).sort((a, b) => b.cents - a.cents || a.id - b.id).slice(0, BEST);
}

/** GET /reports/sales?month=2026-03 */
async function salesReport({ query }) {
  const month = query.month ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "Give a month like 2026-03");
  const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const days = [];
  const sold = [];
  for (let i = 1; i <= length; i++) {
    const day = `${month}-${String(i).padStart(2, "0")}`;
    const lines = await linesOf(day);
    const items = lines.filter((l) => l.product_id !== null);
    sold.push(...items);
    days.push({ day, orders: new Set(lines.map((l) => l.order_id)).size, cents: worth(items) });
  }
  return { month, total: days.reduce((sum, d) => sum + d.cents, 0), days, best: bestProducts(sold) };
}

module.exports = { salesReport };
