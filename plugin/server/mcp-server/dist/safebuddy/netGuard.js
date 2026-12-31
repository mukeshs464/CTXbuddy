// packages/mcp-server/dist/safebuddy/netGuard.js
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
process.env.SAFEBUDDY_GUARD_FILE && fs.appendFileSync(process.env.SAFEBUDDY_GUARD_FILE, `${process.argv[1] ?? "node"}
`);
var HERE = "127.0.0.1", isHere = (host) => /^(?:localhost|127(?:\.\d+){3}|::1|::ffff:127(?:\.\d+){3})$/i.test(String(host)), allowed = new Set((process.env.SAFEBUDDY_PORTS ?? "").split(",").map(Number)), portAllowed = (port) => Number(port) >= 32768 || allowed.has(Number(port));
function refused(host) {
  return Object.assign(new Error(`SafeBuddy blocked a connection to ${String(host)}`), { code: "ECONNREFUSED" });
}
var connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function(...args) {
  let first = Array.isArray(args[0]) ? args[0][0] : args[0], options = typeof first == "object" && first !== null ? first : null, host = options ? options.host : typeof args[1] == "string" ? args[1] : void 0, port = options ? options.port : first;
  return !options?.path && (host && !isHere(host) || !portAllowed(port)) ? (process.nextTick(() => this.destroy(refused(`${host ?? "localhost"}:${String(port)}`))), this) : connect.apply(this, args);
};
var listen = net.Server.prototype.listen;
net.Server.prototype.listen = function(...args) {
  let [first, ...rest] = args;
  if (typeof first == "object" && first !== null) {
    let options = first;
    return listen.apply(this, options.port === void 0 ? args : [{ ...options, host: HERE }, ...rest]);
  }
  if (typeof first == "number" || typeof first == "string" && /^\d+$/.test(first)) {
    let callback = args.find((a) => typeof a == "function");
    return listen.apply(this, [{ port: Number(first), host: HERE }, ...callback ? [callback] : []]);
  }
  return listen.apply(this, args);
};
var lookup = dns.lookup;
dns.lookup = function(host, ...rest) {
  if (!host || net.isIP(String(host)) || isHere(host))
    return lookup.call(dns, host, ...rest);
  let callback = rest.at(-1);
  return typeof callback == "function" && process.nextTick(() => callback(refused(host))), {};
};
