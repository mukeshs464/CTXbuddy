// packages/mcp-server/dist/safebuddy/data/read.js
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "../appSession.js";
var MAX_ROWS = 500, HERE = path.dirname(fileURLToPath(import.meta.url)), ASK_NODE = path.join(HERE, "ask.js"), ASK_PYTHON = path.join(HERE, "..", "..", "..", "python-guard", "ask_database.py"), quoted = (name) => `"${name.replace(/"/g, '""')}"`;
async function sqlite(file) {
  let { DatabaseSync } = await import("node:sqlite").catch(() => {
    throw new Error("reading the SQLite file needs Node 22.13 or newer");
  }), db = new DatabaseSync(file, { readOnly: !0 });
  try {
    let tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%'").all(), names = tables.map((t) => t.name), noRowid = new Set(tables.filter((t) => /WITHOUT\s+ROWID/i.test(t.sql)).map((t) => t.name)), columns = [], rows = /* @__PURE__ */ new Map();
    for (let table of names) {
      rows.set(table, Number(db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${quoted(table)} LIMIT ${MAX_ROWS})`).get().n));
      for (let { name } of db.prepare(`PRAGMA table_info(${quoted(table)})`).all()) {
        let newest = noRowid.has(table) ? "" : "ORDER BY rowid DESC", found = db.prepare(`SELECT CAST(${quoted(name)} AS TEXT) AS v FROM ${quoted(table)} WHERE typeof(${quoted(name)}) IN ('text', 'integer') ${newest} LIMIT ${MAX_ROWS}`);
        columns.push({ table, column: name, values: found.all().map((r) => r.v) });
      }
    }
    return { columns, rows, user: null };
  } finally {
    db.close();
  }
}
async function throughApp(app) {
  let command = app.cfg.app.command ?? "", python = /^\s*("[^"]*python[^"]*"|\S*python\S*)/i.exec(command)?.[1] ?? (/uvicorn|flask|gunicorn|manage\.py/.test(command) ? "python" : null), out = "", { database } = app.cfg;
  if (database.kind !== "url")
    throw new Error("no database address");
  let env = { ...app.env(), SAFEBUDDY_DATABASE: database.url, SAFEBUDDY_ROWS: String(MAX_ROWS) };
  await runCommand(python ? `${python} "${ASK_PYTHON}"` : `"${process.execPath}" "${ASK_NODE}"`, app.dir, env, (t) => out += t);
  let line = out.split(/\r?\n/).find((l) => l.startsWith("SAFEBUDDY"));
  if (!line)
    throw new Error("the database did not answer SafeBuddy");
  let said = JSON.parse(line.slice(9));
  if (said.error)
    throw new Error(said.error);
  return { columns: said.columns, rows: new Map(Object.entries(said.rows)), user: said.user };
}
function readStored(app) {
  let { database } = app.cfg;
  return database.kind === "file" ? sqlite(path.join(app.dir, database.file)) : throughApp(app);
}
export {
  MAX_ROWS,
  readStored
};
