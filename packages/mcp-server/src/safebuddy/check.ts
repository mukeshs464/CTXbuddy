/** One full check: map, access table, attacks, results. */
import { spawnSync } from "node:child_process";
import path from "node:path";
import type { ContextCompiler } from "@ctx-compile/compiler";
import type { SecurityFinding, SecurityReport } from "@ctx-compile/contract";
import { copyAt } from "../proofBase.js";
import { accessTable, toAccessRow, type Row } from "./access.js";
import { ACCESS_CHECKS } from "./checks/access.js";
import { findingOf, type Check } from "./checks/check.js";
import type { SafeConfig } from "./config.js";
import { atOnce } from "./pool.js";
import { findPages } from "./surface.js";
import { TestApp } from "./testApp.js";
import { World } from "./world.js";

export const CHECKS: Check[] = ACCESS_CHECKS;

/** Said in every report until these attacks exist, so that a clean table is not read as "everything is safe". */
export const NOT_COVERED = [
  "input: SQL injection, XSS, wrong or very long values, uploads, reading files, calling internal addresses",
  "accounts: CSRF, CORS, rate limits, sessions after logout, how passwords are stored",
  "secrets in code and Git history, known problems in libraries, HTTPS and security headers",
  "money and data: prices, webhooks, encryption, database permissions",
];

const ORDER = ["GET", "POST", "PATCH", "PUT", "DELETE"];
type Say = (line: string) => void;

export function commitOf(repoPath: string, ref = "HEAD"): string {
  const r = spawnSync("git", ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`], { cwd: repoPath, encoding: "utf-8", windowsHide: true });
  if (r.status !== 0) throw new Error(`${repoPath} has no commit "${ref}". SafeBuddy works on a copy made by Git, so commit the project first.`);
  return r.stdout.trim();
}

/** Opens the app at `commit` in a temporary copy; `use` gets it with everybody logged in. */
export async function withApp<T>(
  o: { repoPath: string; commit: string; cfg: SafeConfig; compiler: ContextCompiler; say: Say; data?: string },
  use: (world: World) => Promise<T>
): Promise<T> {
  const copy = copyAt(o.repoPath, o.commit);
  try {
    const dir = path.join(copy.cwd, path.relative(o.repoPath, o.cfg.app.appDir));
    const app = await TestApp.open(o.cfg, dir, o.say, o.data);
    try {
      const { pages, notes } = await findPages(o.compiler, o.cfg, dir, copy.cwd, app.env());
      if (pages.length === 0) throw new Error("No pages were found in the code.");
      o.say(`${pages.length} pages found at commit ${o.commit.slice(0, 7)}`);
      const world = new World(o.cfg, app, accessTable(o.cfg, pages), notes);
      await world.open();
      return await use(world);
    } finally {
      await app.close();
    }
  } finally {
    copy.remove();
  }
}

export async function attackAll(world: World, say: Say, only: (check: Check, row: Row) => boolean = () => true): Promise<SecurityFinding[]> {
  const rows = [...world.rows].sort((x, y) => ORDER.indexOf(x.page.method) - ORDER.indexOf(y.page.method));
  const out: SecurityFinding[] = [];
  for (const check of CHECKS) {
    const mine = rows.filter((r) => check.applies(r) && only(check, r));
    if (mine.length === 0) continue;
    // The attacks before this one changed and deleted things.
    if (out.length > 0) await world.reset();
    const failed = (f: SecurityFinding) => f.result === "NOT CHECKED" && /status 5\d\d/.test(f.reason);
    const attack = async (row: Row) => findingOf(check, row, await check.run(world, row).catch((e: Error) => ({ result: "NOT CHECKED" as const, reason: e.message })));
    const reads = mine.filter((r) => r.page.method === "GET");
    const found = await atOnce(reads, attack);
    // Pages that write when they are opened can fail beside others, so these get a second look on their own.
    for (const [i, f] of found.entries()) if (failed(f)) found[i] = await attack(reads[i]);
    out.push(...found);
    for (const row of mine) if (row.page.method !== "GET") out.push(await attack(row));
    const holes = out.filter((f) => f.check === check.id && f.result === "HOLE PROVEN").length;
    say(`${check.title}: ${mine.length} pages, ${holes} proven holes`);
  }
  return out;
}

export function newRunId(kind: string, now = new Date()): string {
  return `${kind}-${now.toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}`;
}

export async function runCheck(o: { repoPath: string; cfg: SafeConfig; compiler: ContextCompiler; say: Say; ref?: string }): Promise<SecurityReport> {
  const commit = commitOf(o.repoPath, o.ref);
  return withApp({ ...o, commit }, async (world) => {
    const findings = await attackAll(world, o.say);
    const now = new Date();
    return {
      schemaVersion: "1" as const,
      kind: "check" as const,
      runId: newRunId("check", now),
      createdAt: now.toISOString(),
      commit,
      access: world.rows.map(toAccessRow),
      findings,
      notCovered: NOT_COVERED,
      notes: world.notes,
    };
  });
}
