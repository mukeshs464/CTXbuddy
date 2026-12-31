/** The database has its own thread, so a long query does not stop the server from answering others. */
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const worker = new Worker(path.join(__dirname, "worker.js"));
const open = new Map();
let last = 0;

const ready = new Promise((resolve, reject) => {
  worker.once("message", resolve);
  worker.once("error", reject);
});
ready.then(() =>
  worker.on("message", ({ id, rows, error }) => {
    const { resolve, reject } = open.get(id);
    open.delete(id);
    if (error) reject(new Error(error));
    else resolve(rows);
  })
);

/** All rows of a query. */
async function all(sql, params = []) {
  await ready;
  return new Promise((resolve, reject) => {
    open.set(++last, { resolve, reject });
    worker.postMessage({ id: last, sql, params });
  });
}

/** The first row, or undefined. */
const get = async (sql, params) => (await all(sql, params))[0];

module.exports = { all, get, ready, close: () => worker.terminate() };
