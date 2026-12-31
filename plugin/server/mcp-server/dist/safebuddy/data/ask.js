// packages/mcp-server/dist/safebuddy/data/ask.js
import { createRequire } from "node:module";
import path from "node:path";
var url = process.env.SAFEBUDDY_DATABASE ?? "", rows = Number(process.env.SAFEBUDDY_ROWS ?? 500), load = createRequire(path.join(process.cwd(), "package.json"));
function driver(names) {
  for (let name of names)
    try {
      return { name, module: load(name) };
    } catch {
    }
  throw new Error(`the app has none of these database drivers: ${names.join(", ")}`);
}
async function connect() {
  if (/^mysql|^mariadb/.test(url)) {
    let { module: module2 } = driver(["mysql2/promise"]), db2 = await module2.createConnection(url);
    return { ask: async (sql) => (await db2.query(sql))[0], end: () => db2.end(), mysql: !0 };
  }
  let { name, module } = driver(["pg", "postgres"]);
  if (name === "pg") {
    let db2 = new module.Client({ connectionString: url });
    return await db2.connect(), { ask: async (sql) => (await db2.query(sql)).rows, end: () => db2.end(), mysql: !1 };
  }
  let db = module(url);
  return { ask: async (sql) => [...await db.unsafe(sql)], end: () => db.end(), mysql: !1 };
}
async function rights(ask, mysql) {
  if (mysql) {
    let grants = (await ask("SHOW GRANTS")).map((g) => String(Object.values(g)[0])), [{ name }] = await ask("SELECT CURRENT_USER() AS name"), everywhere = grants.filter((g) => / ON \*\.\*/.test(g));
    return { name: String(name), admin: ["ALL PRIVILEGES", "SUPER", "CREATE USER", "SHUTDOWN", "FILE"].filter((r) => everywhere.some((g) => new RegExp(`\\b${r}\\b`).test(g))) };
  }
  let [me] = await ask("SELECT rolname AS name, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = current_user"), names = { rolsuper: "superuser", rolcreaterole: "may create users", rolcreatedb: "may create databases", rolbypassrls: "ignores row security" };
  return { name: String(me?.name), admin: Object.keys(names).filter((k) => me?.[k] === !0).map((k) => names[k]) };
}
async function main() {
  let { ask, end, mysql } = await connect();
  try {
    let q = (n) => mysql ? `\`${String(n).replace(/`/g, "``")}\`` : `"${String(n).replace(/"/g, '""')}"`, found = await ask(`SELECT table_schema AS s, table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE ${mysql ? "table_schema = DATABASE()" : "table_schema NOT IN ('pg_catalog', 'information_schema')"} ORDER BY table_name, ordinal_position`), count = {}, columns = [];
    for (let { s, t, c, d } of found) {
      let table = `${q(s)}.${q(t)}`;
      if (count[String(t)] ??= Number((await ask(`SELECT COUNT(*) AS n FROM (SELECT 1 FROM ${table} LIMIT ${rows}) AS some_rows`))[0].n), !/char|text|int|numeric|decimal|json/i.test(String(d)))
        continue;
      let values = await ask(`SELECT CAST(${q(c)} AS ${mysql ? "CHAR" : "TEXT"}) AS v FROM ${table} WHERE ${q(c)} IS NOT NULL LIMIT ${rows}`);
      columns.push({ table: String(t), column: String(c), values: values.map((r) => String(r.v)) });
    }
    return { columns, rows: count, user: await rights(ask, mysql) };
  } finally {
    await end();
  }
}
main().catch((e) => ({ error: e.message.replace(/\/\/[^@\s]*@/g, "//<hidden>@") })).then((said) => process.stdout.write(`
SAFEBUDDY${JSON.stringify(said)}
`));
