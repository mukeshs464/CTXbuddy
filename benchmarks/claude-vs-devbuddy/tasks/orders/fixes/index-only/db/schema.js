const TABLES = `
  CREATE TABLE categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE products (id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL, name TEXT NOT NULL, cents INTEGER NOT NULL);
  CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE orders (id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL, day TEXT NOT NULL, note TEXT);
  CREATE TABLE order_items (order_id INTEGER NOT NULL, product_id INTEGER NOT NULL, quantity INTEGER NOT NULL, cents INTEGER NOT NULL);
  CREATE TABLE stock_moves (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, change INTEGER NOT NULL);
  CREATE TABLE supplier_prices (product_id INTEGER PRIMARY KEY, cents INTEGER NOT NULL);
`;

const INDEXES = `
  CREATE INDEX products_category ON products (category_id);
  CREATE INDEX orders_customer ON orders (customer_id);
  CREATE INDEX orders_day ON orders (day);
  CREATE INDEX order_items_order ON order_items (order_id);
  CREATE INDEX stock_moves_product ON stock_moves (product_id);
`;

function createTables(database) {
  database.exec(TABLES);
  database.exec(INDEXES);
}

module.exports = { createTables };
