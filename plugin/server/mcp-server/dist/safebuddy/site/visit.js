// packages/mcp-server/dist/safebuddy/site/visit.js
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
var TIMEOUT_MS = 15e3, MAX_BYTES = 3e6, isThisComputer = (host) => /^(?:localhost|127\.\d+\.\d+\.\d+|\[?::1\]?)$/i.test(host), PRIVATE = new net.BlockList();
for (let [address, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]])
  PRIVATE.addSubnet(address, bits, "ipv4");
for (let [address, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]])
  PRIVATE.addSubnet(address, bits, "ipv6");
function isPrivateAddress(address) {
  let mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  return mapped ? PRIVATE.check(mapped, "ipv4") : net.isIPv6(address) ? PRIVATE.check(address, "ipv6") : PRIVATE.check(address, "ipv4");
}
var refused = (host) => new Error(`${host} is inside a private network. SafeBuddy only looks at public websites and at this computer.`), publicOnly = (host, options, done) => {
  dns.lookup(host, { ...options, all: !0 }, (error, found) => {
    if (error)
      return done(error, "", 4);
    if (found.some((a) => isPrivateAddress(a.address)))
      return done(refused(host), "", 4);
    if (options.all)
      return done(null, found);
    done(null, found[0].address, found[0].family);
  });
};
function visit(address, headers = {}) {
  let url = new URL(address);
  if (!/^https?:$/.test(url.protocol))
    return Promise.reject(new Error(`${url.protocol} is not a website`));
  let host = url.hostname.replace(/^\[|\]$/g, ""), here = isThisComputer(url.hostname);
  return !here && net.isIP(host) && isPrivateAddress(host) ? Promise.reject(refused(host)) : new Promise((resolve, reject) => {
    let req = (url.protocol === "https:" ? https : http).get(url, { agent: !1, timeout: TIMEOUT_MS, headers: { "User-Agent": "SafeBuddy light check", Accept: "text/html,*/*;q=0.8", "Accept-Encoding": "identity", ...headers }, ...here ? {} : { lookup: publicOnly } }, (res) => {
      let chunks = [], size = 0, done = () => resolve({ address, status: res.statusCode ?? 0, type: String(res.headers["content-type"] ?? ""), text: Buffer.concat(chunks).toString("utf-8"), headers: res.headers });
      res.on("data", (c) => {
        chunks.push(c), size += c.length, size > MAX_BYTES && (done(), req.destroy());
      }), res.on("end", done), res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error(`no answer in ${TIMEOUT_MS / 1e3} seconds`))), req.on("error", reject);
  });
}
export {
  isPrivateAddress,
  isThisComputer,
  visit
};
