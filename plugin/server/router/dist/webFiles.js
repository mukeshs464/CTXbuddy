// packages/router/dist/webFiles.js
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
var TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".mp4": "video/mp4"
}, API_SCRIPT = "window.__CTX_API__=location.origin", pagePolicy = () => [
  "default-src 'self'",
  `script-src 'self' 'sha256-${createHash("sha256").update(API_SCRIPT).digest("base64")}'`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  `connect-src 'self' ${cloudResults()}`,
  "frame-src http://127.0.0.1:*",
  // DevBuddy's own page, which runs on this computer
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");
function cloudResults() {
  let other = process.env.VITE_PERF_RESULTS_URL;
  return other && URL.canParse(other) ? new URL(other).origin : "https://raw.githubusercontent.com";
}
async function serveWeb(res, webDir, pathname) {
  let root = path.resolve(webDir), name;
  try {
    name = decodeURIComponent(pathname);
  } catch {
    return !1;
  }
  let file = path.resolve(root, `.${name === "/" ? "/index.html" : name}`), type = TYPES[path.extname(file).toLowerCase()];
  if (!type || !file.startsWith(root + path.sep))
    return !1;
  let body;
  try {
    body = await fs.readFile(file);
  } catch {
    return !1;
  }
  return file === path.join(root, "index.html") && (body = body.toString("utf-8").replace("<head>", `<head><script>${API_SCRIPT}</script>`)), type.startsWith("text/html") && res.setHeader("Content-Security-Policy", pagePolicy()), res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" }), res.end(body), !0;
}
export {
  serveWeb
};
