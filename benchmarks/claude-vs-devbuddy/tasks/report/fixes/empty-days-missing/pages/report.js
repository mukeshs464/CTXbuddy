const db = require("../db");
const { HttpError } = require("../lib/router");

const BEST = 20;

/** GET /reports/sales?month=2026-03 */
async function salesReport({ query }) {
  const month = query.month ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, "Give a month like 2026-03");
  const [from, to] = [`${month}-01`, `${month}-31`];
  const byDay = await db.all(
    `SELECT o.day, COUNT(DISTINCT o.id) AS orders, COALESCE(SUM(i.quantity * i.cents), 0) AS cents
     FROM orders o LEFT JOIN order_items i ON i.order_id = o.id WHERE o.day BETWEEN ? AND ? GROUP BY o.day`,
    [from, to]
  );
  const sold = new Map(byDay.map((d) => [d.day, d]));
  const length = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const days = Array.from({ length }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`;
    return { day, orders: sold.get(day)?.orders ?? 0, cents: sold.get(day)?.cents ?? 0 };
  });
  const best = await db.all(
    `SELECT p.id, p.name, SUM(i.quantity) AS sold, SUM(i.quantity * i.cents) AS cents
     FROM orders o JOIN order_items i ON i.order_id = o.id JOIN products p ON p.id = i.product_id
     WHERE o.day BETWEEN ? AND ? GROUP BY p.id ORDER BY cents DESC, p.id LIMIT ?`,
    [from, to, BEST]
  );
  const open = days.filter((d) => d.orders > 0);
  return { month, total: open.reduce((sum, d) => sum + d.cents, 0), days: open, best };
}

module.exports = { salesReport };
