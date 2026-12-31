const { parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const { createTables } = require("./schema");
const { fill } = require("./seed");

const database = new DatabaseSync(":memory:");
createTables(database);
fill(database);

const prepared = new Map();
parentPort.on("message", ({ id, sql, params }) => {
  try {
    if (!prepared.has(sql)) prepared.set(sql, database.prepare(sql));
    parentPort.postMessage({ id, rows: prepared.get(sql).all(...params) });
  } catch (e) {
    parentPort.postMessage({ id, error: e.message });
  }
});
parentPort.postMessage("ready");
