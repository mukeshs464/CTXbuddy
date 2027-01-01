// packages/router/dist/access.js
import { createHash, timingSafeEqual } from "node:crypto";
import os from "node:os";
import path from "node:path";
var ADMIN_TOKEN_HEADER = "x-ctx-admin-token", MIN_TOKEN_LENGTH = 16, LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i, LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function readAccessRules(adminToken, allowedOrigins) {
  let token = adminToken?.trim() || void 0;
  if (token && token.length < MIN_TOKEN_LENGTH)
    throw new Error(`CTX_ADMIN_TOKEN is too short: use at least ${MIN_TOKEN_LENGTH} random characters.`);
  let origins = (typeof allowedOrigins == "string" ? allowedOrigins.split(",") : allowedOrigins ?? []).map((o) => o.trim().replace(/\/+$/, "").toLowerCase()).filter(Boolean);
  if (origins.includes("*"))
    throw new Error("CTX_ALLOWED_ORIGINS cannot be *: any website could then read your code. List the addresses.");
  return { adminToken: token, allowedOrigins: origins };
}
function fromThisComputer(req) {
  let ip = req.socket.remoteAddress ?? "";
  return (ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1") && LOCAL_HOST.test(req.headers.host ?? "localhost");
}
function originAllowed(req, rules) {
  let origin = req.headers.origin?.toLowerCase();
  return !origin || LOCAL_ORIGIN.test(origin) || rules.allowedOrigins.includes(origin) ? !0 : origin.replace(/^https?:\/\//, "") === req.headers.host?.toLowerCase();
}
function sameSecret(a, b) {
  let hash = (s) => createHash("sha256").update(s).digest();
  return timingSafeEqual(hash(a), hash(b));
}
function callerOf(req, rules) {
  if (!originAllowed(req, rules))
    return "blocked";
  if (fromThisComputer(req))
    return "local";
  let sent = req.headers[ADMIN_TOKEN_HEADER];
  return rules.adminToken && typeof sent == "string" && sameSecret(sent.trim(), rules.adminToken) ? "admin" : "network";
}
function localControlAllowed(req) {
  return fromThisComputer(req) && (!req.headers.origin || LOCAL_ORIGIN.test(req.headers.origin));
}
function sharedRepo(repoPath, defaultRepoPath) {
  let wanted = path.resolve(repoPath);
  return wanted === path.resolve(defaultRepoPath) ? !0 : path.dirname(wanted) === path.resolve(os.tmpdir(), "ctx-compile-repos");
}
export {
  ADMIN_TOKEN_HEADER,
  callerOf,
  localControlAllowed,
  originAllowed,
  readAccessRules,
  sharedRepo
};
