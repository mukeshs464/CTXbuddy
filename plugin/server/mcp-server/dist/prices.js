// packages/mcp-server/dist/prices.js
import fs from "node:fs";
import path from "node:path";
import { storeDir } from "./store.js";
var PRICES_AS_OF = "2026-12", DEFAULT_PRICES = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-opus-4-5": { input: 5, output: 25, cacheRead: 0.5 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-sonnet-4-5": { input: 3, output: 15, cacheRead: 0.3 },
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    long: { over: 1e5, input: 0.5, output: 2.5, cacheRead: 0.05 }
  },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 }
}, CACHE_WRITE_5M = 1.25, CACHE_WRITE_1H = 2, FAST_MODE = 2, pricesFile = () => path.join(storeDir(), "prices.json");
function loadPrices(file = pricesFile()) {
  let own;
  try {
    own = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch (e) {
    if (e.code === "ENOENT")
      return DEFAULT_PRICES;
    throw new Error(`${file} is not valid JSON: ${e.message}`);
  }
  for (let [model, p] of Object.entries(own))
    if (![p?.input, p?.output, p?.cacheRead].every((v) => typeof v == "number" && v >= 0))
      throw new Error(`${file}: "${model}" needs the numbers input, output and cacheRead (dollars per million tokens)`);
  return { ...DEFAULT_PRICES, ...own };
}
function requestCost(model, u, prices) {
  let listed = prices[model] ?? prices[model.replace(/-\d{8}$/, "").replace(/\[.*\]$/, "")];
  if (!listed)
    return null;
  let fresh = u.input_tokens ?? 0, read = u.cache_read_input_tokens ?? 0, written = u.cache_creation_input_tokens ?? 0, hour = Math.min(written, u.cache_creation?.ephemeral_1h_input_tokens ?? 0), p = listed.long && fresh + read + written > listed.long.over ? listed.long : listed, dollars = (fresh * p.input + (written - hour) * p.input * CACHE_WRITE_5M + hour * p.input * CACHE_WRITE_1H + read * p.cacheRead + (u.output_tokens ?? 0) * p.output) / 1e6;
  return u.speed === "fast" ? dollars * FAST_MODE : dollars;
}
export {
  PRICES_AS_OF,
  loadPrices,
  pricesFile,
  requestCost
};
