/**
 * Is this computer as fast as the limits expect, right now? On battery, or with heavy programs open, a
 * laptop can be half as fast, and then a correct fix misses its limit. So a shop that is known to be
 * good is measured first: it must be clearly within its limit.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { load } from "./load.mjs";
import { startShop, TASKS, writeShop } from "./shop.mjs";

/** The page that needs the most from the processor. */
const HARDEST = TASKS.find((t) => t.name === "report");
/** A small correct fix of that page takes about twice as long as the thorough one, and must still fit. */
const ROOM = 0.45;

export async function speed() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "speed-"));
  try {
    writeShop(HARDEST, dir, "good");
    const shop = await startShop(dir);
    const { p95 } = await load(shop.base, HARDEST.load, { seconds: 2, warmUp: 1 }).finally(shop.stop);
    return { ms: Math.round(p95), needed: Math.round(HARDEST.limitMs * ROOM), ok: p95 <= HARDEST.limitMs * ROOM };
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined);
  }
}

export const tooSlow = ({ ms, needed }) => `The computer is too slow right now: a good shop needs ${ms} ms, and it should need less than ${needed}. Plug it in and close heavy programs.`;

/** Waits until the computer is fast, looking again every half minute. */
export async function untilFast(say, measure = speed, pause = 30_000) {
  for (let told = false; ; ) {
    const now = await measure();
    if (now.ok) return;
    if (!told) say(`${tooSlow(now)} Waiting; it goes on by itself.`);
    told = true;
    await new Promise((r) => setTimeout(r, pause));
  }
}

/** Measures only while the computer is fast: before it and after it too, because a laptop can slow down in between. */
export async function atFullSpeed(measure, say, look = speed, pause) {
  for (;;) {
    await untilFast(say, look, pause);
    const result = await measure();
    if ((await look()).ok) return result;
    say("The computer became slow while this was measured, so it is measured again.");
  }
}
