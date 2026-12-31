// packages/mcp-server/dist/safebuddy/access.js
import { matchesPage } from "./config.js";
import { paramsOf } from "./surface.js";
var ADMIN = /admin|staff|superuser|permission_?required/i, LOGIN = /auth|login|logged|signed|session|jwt|token|passport|current_?user|protect|require_?user|verify/i, TURNS_AWAY = /\b(?:401|403)\b|unauthori[sz]ed|forbidden|\/login\b/i, CALLER = /\b(?:req|request|ctx|c|g)\.(?:user|session|auth)\b|\bcurrent_user\b/;
function rowFor(cfg, page) {
  let row = (level, sure, why) => ({ page, level, sure, why }), said = cfg.access.find((a) => matchesPage(a.page, page.method, page.path));
  if (said)
    return row(said.level, !0, `${said.page} in safebuddy.yml`);
  if (cfg.webhooks.some((w) => matchesPage(w.request, page.method, page.path)))
    return row("anyone", !0, "webhooks in safebuddy.yml: another company's computer calls it");
  if (cfg.login && matchesPage(cfg.login.request, page.method, page.path))
    return row("anyone", !0, "the login page");
  let own = paramsOf(page.path).length > 0 ? "owner" : "user", admin = page.guards.find((g) => ADMIN.test(g));
  if (admin)
    return row("admin", !0, `the code puts ${admin} in front of it`);
  if (page.path.split("/").some((s) => /^(?:admin|staff)$/i.test(s)))
    return row("admin", !0, "its address is under /admin");
  let login = page.guards.find((g) => LOGIN.test(g) && !/optional/i.test(g));
  if (login)
    return row(own, !0, `the code puts ${login} in front of it`);
  if (CALLER.test(page.code)) {
    let strict = TURNS_AWAY.test(page.code);
    return row(own, strict, strict ? "its code turns away people who are not logged in" : "its code reads the logged-in user but turns nobody away");
  }
  return row(own, !1, "nothing in the code says who may use it");
}
var folders = (path) => {
  let parts = path.replace(/\/$/, "").split("/").slice(0, -1);
  return parts.map((_, i) => `${parts.slice(0, parts.length - i).join("/")}/`).filter((f) => f !== "/");
};
function accessTable(cfg, pages) {
  let rows = pages.map((p) => rowFor(cfg, p));
  return rows.map((row) => {
    if (row.level === "admin" || row.why.endsWith("in safebuddy.yml"))
      return row;
    for (let folder of folders(row.page.path)) {
      let beside = rows.filter((r) => r !== row && r.page.path.startsWith(folder));
      if (beside.length < 4)
        continue;
      let admin = beside.filter((r) => r.level === "admin").length;
      return admin / beside.length >= 0.8 ? { ...row, level: "admin", sure: !1, why: `${admin} of ${beside.length} pages beside it are for admins only` } : row;
    }
    return row;
  });
}
var withoutNames = (page) => page.replace(/:[A-Za-z_]\w*/g, ":");
function keepLevels(rows, before) {
  for (let r of rows) {
    let old = before.find((b) => withoutNames(b.page) === withoutNames(r.page.id));
    old && (old.sure || !r.sure) && Object.assign(r, { level: old.level, sure: old.sure, why: old.why });
  }
}
var toAccessRow = (r) => ({ page: r.page.id, level: r.level, sure: r.sure, why: r.why, guards: r.page.guards });
export {
  accessTable,
  keepLevels,
  rowFor,
  toAccessRow,
  withoutNames
};
