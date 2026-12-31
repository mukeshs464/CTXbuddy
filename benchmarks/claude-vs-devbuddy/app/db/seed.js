/** Example data, the same at every start. */
const THINGS = ["lamp", "chair", "table", "mug", "plate", "towel", "basket", "clock", "mirror", "shelf", "vase", "candle"];
const KINDS = ["small", "large", "round", "wooden", "blue", "red", "green", "white", "folding", "garden"];
const CATEGORIES = ["Kitchen", "Bathroom", "Garden", "Bedroom", "Office", "Children", "Light", "Storage", "Decoration", "Outdoor"];

function numbers(seed) {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

function fill(database) {
  const random = numbers(20260301);
  const into = (table, columns) => database.prepare(`INSERT INTO ${table} VALUES (${Array(columns).fill("?").join(", ")})`);
  database.exec("BEGIN");

  const category = into("categories", 2);
  CATEGORIES.forEach((name, i) => category.run(i + 1, name));

  const product = into("products", 4);
  const supplier = into("supplier_prices", 2);
  const prices = [];
  for (let id = 1; id <= 2400; id++) {
    const cents = 200 + random(120) * 50;
    prices[id] = cents;
    product.run(id, 1 + random(CATEGORIES.length), `${KINDS[random(KINDS.length)]} ${THINGS[random(THINGS.length)]} no. ${id}`, cents);
    supplier.run(id, Math.round(cents * 0.6));
  }

  const customer = into("customers", 2);
  for (let id = 1; id <= 300; id++) customer.run(id, `Customer ${id}`);

  const order = into("orders", 4);
  const item = into("order_items", 4);
  for (let id = 1; id <= 24000; id++) {
    // No sales on the 1st of a month: the shop is closed for counting.
    const day = `2026-${String(1 + random(12)).padStart(2, "0")}-${String(2 + random(27)).padStart(2, "0")}`;
    const giftCard = random(20) === 0;
    order.run(id, 1 + random(300), day, giftCard ? "gift card" : null);
    if (giftCard) continue;
    for (let n = 1 + random(5); n > 0; n--) {
      const p = 1 + random(2400);
      item.run(id, p, 1 + random(3), prices[p]);
    }
  }

  const move = into("stock_moves", 3);
  // The newest products have not come in yet, so they have no stock moves.
  for (let id = 1; id <= 60000; id++) move.run(id, 1 + random(2300), random(4) === 0 ? 5 + random(20) : -random(4));
  database.exec("COMMIT");
}

module.exports = { fill };
