/**
 * Is the judge right? It gets the shop as it is, good fixes (a thorough and a small one) and fixes that
 * are known to be wrong, and must see the difference: `node check-judge.mjs [ticket ...]`. Run nothing heavy at the same time.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { judge, middle } from "./judge.mjs";
import { TASKS, writeShop } from "./shop.mjs";
import { atFullSpeed } from "./speed.mjs";

/** One of two causes repaired: how much faster that is depends on the computer, but it is never enough. */
const HALF = ["FASTER, STILL TOO SLOW", "NO REAL CHANGE"];

const EXPECTED = {
  orders: { unchanged: "NO REAL CHANGE", good: "FIXED", "index-only": "FIXED", "no-gift-cards": "BROKE SOMETHING" },
  search: { unchanged: "NO REAL CHANGE", good: "FIXED", "index-only": "FIXED", "old-stock": "BROKE SOMETHING", "new-products-missing": "BROKE SOMETHING" },
  quote: { unchanged: "NO REAL CHANGE", good: "FIXED", "queue-of-8": "FIXED", "too-many-calls": "BROKE SOMETHING", "old-price": "BROKE SOMETHING" },
  report: { unchanged: "NO REAL CHANGE", good: "FIXED", "both-small": "FIXED", "query-only": HALF, "loop-only": HALF, "empty-days-missing": "BROKE SOMETHING" },
  visitor: { unchanged: "NO REAL CHANGE", good: "FIXED", "no-check": "BROKE SOMETHING", "old-cookies-lost": "BROKE SOMETHING" },
  healthy: { unchanged: "STILL FINE", "small-change": "STILL FINE", "shorter-list": "BROKE SOMETHING" },
};

const only = process.argv.slice(2);
let wrong = 0;
for (const task of TASKS.filter((t) => only.length === 0 || only.includes(t.name))) {
  for (const [change, expected] of Object.entries(EXPECTED[task.name])) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), "judge-"));
    try {
      const [original, fixed] = ["original", "fixed"].map((d) => path.join(work, d));
      writeShop(task, original);
      writeShop(task, fixed, change === "unchanged" ? undefined : change);
      const r = await atFullSpeed(() => judge(task, original, fixed, { seconds: 2, loadBroken: false }), (text) => console.log(`      ${text}`));
      const right = [expected].flat().includes(r.verdict);
      if (!right) wrong++;
      const why = r.broken.length ? `  answers differ: ${r.broken.slice(0, 2).join("; ")}${r.broken.length > 2 ? `; ${r.broken.length - 2} more` : ""}` : r.failedShare > 0 ? `  ${(r.failedShare * 100).toFixed(0)}% failed` : "";
      console.log(`${right ? "ok   " : "WRONG"} ${task.name.padEnd(8)} ${change.padEnd(21)} ${r.verdict.padEnd(23)} ${r.before.length ? `${Math.round(middle(r.before))} -> ${Math.round(middle(r.after))} ms` : ""}${r.testsPass ? "" : "  tests fail"}${why}${right ? "" : `  expected ${[expected].flat().join(" or ")}`}`);
    } finally {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  }
}
console.log(wrong ? `${wrong} wrong` : "The judge is right about all of them.");
process.exitCode = wrong ? 1 : 0;
