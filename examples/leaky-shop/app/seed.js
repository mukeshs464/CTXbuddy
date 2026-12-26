// Makes a new shop.db with three test users. `node seed.js`
const { db, run } = require('./db');
const { hashPassword } = require('./passwords');

db.exec(`
  DROP TABLE IF EXISTS users; DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS products;
  DROP TABLE IF EXISTS orders; DROP TABLE IF EXISTS invoices; DROP TABLE IF EXISTS addresses;
  DROP TABLE IF EXISTS reviews; DROP TABLE IF EXISTS wishlists;
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT UNIQUE, email TEXT, phone TEXT, password TEXT, role TEXT DEFAULT 'customer');
  CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER);
  CREATE TABLE products (id INTEGER PRIMARY KEY, name TEXT, price_cents INTEGER);
  CREATE TABLE orders (id INTEGER PRIMARY KEY, user_id INTEGER, note TEXT, total_cents INTEGER, status TEXT DEFAULT 'open');
  CREATE TABLE invoices (id INTEGER PRIMARY KEY, user_id INTEGER, number TEXT, total_cents INTEGER);
  CREATE TABLE addresses (id INTEGER PRIMARY KEY, user_id INTEGER, street TEXT, city TEXT);
  CREATE TABLE reviews (id INTEGER PRIMARY KEY, user_id INTEGER, author TEXT, product_id INTEGER, text TEXT);
  CREATE TABLE wishlists (id INTEGER PRIMARY KEY, user_id INTEGER, title TEXT, shared INTEGER);
`);

const people = [
  ['asha', 'asha@shop.test', '555-0101', 'customer'],
  ['bilal', 'bilal@shop.test', '555-0102', 'customer'],
  ['root', 'root@shop.test', '555-0100', 'admin'],
];
for (const [name, email, phone, role] of people) {
  run('INSERT INTO users (name, email, phone, password, role) VALUES (?, ?, ?, ?, ?)', name, email, phone, hashPassword(`${name}-test-pass`), role);
}
for (const [i, name] of ['Ceramic Mug', 'Canvas Tote', 'Desk Lamp', 'Notebook'].entries()) {
  run('INSERT INTO products (name, price_cents) VALUES (?, ?)', name, 900 + i * 500);
}
for (const [user, name] of [[1, 'asha'], [2, 'bilal'], [1, 'asha'], [2, 'bilal']]) {
  run('INSERT INTO orders (user_id, note, total_cents) VALUES (?, ?, ?)', user, `gift from ${name}`, 1400 * user);
  run('INSERT INTO invoices (user_id, number, total_cents) VALUES (?, ?, ?)', user, `INV-${name}`, 1400 * user);
  run('INSERT INTO addresses (user_id, street, city) VALUES (?, ?, ?)', user, `${user} ${name} street`, 'Guwahati');
  run('INSERT INTO reviews (user_id, author, product_id, text) VALUES (?, ?, ?, ?)', user, name, user, `${name} likes it`);
  run('INSERT INTO wishlists (user_id, title, shared) VALUES (?, ?, 1)', user, `${name}'s birthday list`);
}
console.log('seeded');
