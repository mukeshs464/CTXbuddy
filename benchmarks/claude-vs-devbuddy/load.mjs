/** The judge's own load test. It uses nothing from DevBuddy, so DevBuddy does not mark its own work. */
import http from "node:http";

const percentile = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];

/** `atOnce` requests are open all the time, one after the other, over the given pages in turn. */
export async function load(base, pages, { atOnce = 50, seconds = 5, warmUp = 1.5 } = {}) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: atOnce });
  const times = [];
  let failed = 0;
  let next = 0;
  const from = performance.now() + warmUp * 1000;
  const until = from + seconds * 1000;
  const one = () =>
    new Promise((resolve) => {
      const start = performance.now();
      const done = (ok) => {
        // Counted by its start: a request that is still open at the end is waited for, or slow ones would be missing.
        if (start >= from) {
          times.push(performance.now() - start);
          if (!ok) failed++;
        }
        resolve();
      };
      const page = base + pages[next++ % pages.length];
      const send = () => {
        const req = http.get(page, { agent }, (res) => {
          res.resume();
          res.once("end", () => done(res.statusCode === 200));
        });
        // A busy server may close a waiting connection at the same moment. Browsers send again then, and so does this.
        req.once("error", (e) => (req.reusedSocket && e.code === "ECONNRESET" ? send() : done(false)));
      };
      send();
    });
  await Promise.all(
    Array.from({ length: atOnce }, async () => {
      // Very slow pages need longer than the time given: at least one counted answer per connection.
      for (let counted = false; performance.now() < until || !counted; ) {
        counted = performance.now() >= from;
        await one();
      }
    })
  );
  agent.destroy();
  times.sort((a, b) => a - b);
  return { times, failed, p50: percentile(times, 0.5), p95: percentile(times, 0.95), perSecond: times.length / seconds };
}
