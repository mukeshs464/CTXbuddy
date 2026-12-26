/** The whole loop on the practice shop. examples/leaky-shop/score.mjs runs every fix; these are the main cases. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ContextCompiler } from "@ctx-compile/compiler";
import { runCheck } from "./check.js";
import { readSafeConfig } from "./config.js";
import { fixPacket } from "./packet.js";
import { proveFix } from "./prove.js";
import { findPages } from "./surface.js";

const SHOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../examples/leaky-shop");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "leaky-shop-test-"));
after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }));

test("the planted holes are found, a packet names the cause, and fixes get the right verdicts", async () => {
  const load = (file: string) => import(pathToFileURL(path.join(SHOP, file)).href);
  const { HOLES } = (await load("fixes.mjs")) as { HOLES: string[] };
  const { makeRepo } = (await load("make-repo.mjs")) as { makeRepo(dir: string): void };
  // Two repositories on two ports, so that the proofs can run at the same time.
  const [one, two] = [3461, 3462].map((port) => {
    const repoPath = path.join(root, `shop${port}`);
    makeRepo(repoPath);
    const cfg = readSafeConfig(repoPath);
    cfg.app.port = port;
    return { repoPath, cfg, compiler: new ContextCompiler(), say: () => {} };
  });

  const found = await runCheck(one);
  const proven = found.findings.filter((f) => f.result === "HOLE PROVEN").map((f) => `${f.check} ${f.page}`);
  assert.deepEqual(proven.sort(), [...HOLES].sort());
  assert.doesNotMatch(JSON.stringify(found), /asha-test-pass|sid=/);

  const cause = "owner-only:routes/orders.js";
  const packet = await fixPacket({ repoDir: one.repoPath, report: found, cause, pages: (await findPages(one.compiler, one.cfg, one.repoPath, one.repoPath, {})).pages, compiler: one.compiler });
  assert.match(packet, /GET \/api\/orders\/:id \(routes\/orders\.js:\d+\)/);
  assert.match(packet, /do it this project's way\n### GET \/api\/account\/invoices\/:id/);

  const [good, half] = await Promise.all([
    proveFix({ ...one, found, cause, ref: "good/orders" }),
    proveFix({ ...two, found, cause, ref: "wrong/orders-half" }),
  ]);
  assert.equal(good.proof?.verdict, "CLOSED", good.proof?.reasons.join("\n"));
  assert.equal(good.proof?.tests, "pass before, pass after");
  assert.equal(half.proof?.verdict, "STILL OPEN");

  for (const { repoPath } of [one, two]) {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repoPath, encoding: "utf-8" }).trim();
    assert.equal(git("status", "--porcelain"), "", "the user's folder is untouched");
    assert.equal(git("worktree", "list").split("\n").length, 1, "the copies are gone");
  }
});
