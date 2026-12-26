/** The same attack on the version before and after a fix, and what normal users get on both. */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ContextCompiler } from "@ctx-compile/compiler";
import type { SecurityFinding, SecurityReport } from "@ctx-compile/contract";
import { proofBase } from "../proofBase.js";
import { toAccessRow, type Row } from "./access.js";
import { steady, worked } from "./answers.js";
import { attackAll, commitOf, newRunId, NOT_COVERED, withApp } from "./check.js";
import type { SafeConfig } from "./config.js";
import { paramsOf, SAFE_METHODS } from "./surface.js";
import { decideFix } from "./verdict.js";
import { ENDS_SESSION, NAMES, ONLY_ONCE, type Who, type World } from "./world.js";

const PEOPLE: Who[] = ["nobody", "a", "b", "admin"];

export interface Use {
  ok: boolean;
  status: number;
  text: string;
  /** What was opened. The other version is asked for the same, even when its lists happen to show other items. */
  address?: string;
}

type Uses = Map<string, Use>;

const mayUse = (row: Row, who: Who): boolean =>
  !row.sure || row.level === "anyone" || (who === "admin" ? row.level !== "owner" : who !== "nobody" && row.level !== "admin");

/** What everybody gets when they simply open the pages; owners open their own items. `old` is the same on the version before. */
async function reading(world: World, old?: Uses): Promise<Uses> {
  const out: Uses = new Map();
  await world.reset(); // logins as new, with nothing left over from finding the pages
  const open = async ({ page, level }: Row, people: readonly Who[]) => {
    if (page.method !== "GET" || ENDS_SESSION.test(page.path)) return;
    for (const who of people) {
      if (!world.has(who)) continue;
      let address = page.path;
      if (paramsOf(address).length > 0) {
        const owner = who === "b" ? "b" : "a";
        // Without a check on who owns them, items are the same for everybody.
        const items = world.itemsOf(address, owner, owner === "a" ? "b" : "a");
        const known = old?.get(`${who} ${page.id}`)?.address;
        const mine = items === "shared" ? [] : items;
        const chosen = known && (mine.includes(known) || mine.length === 0) ? known : mine[0];
        if (!chosen || (level === "owner" && (who === "nobody" || who === "admin"))) continue;
        address = chosen;
      }
      const answer = await world.get(who).send("GET", address);
      out.set(`${who} ${page.id}`, { ok: worked(answer), status: answer.status, text: steady(answer), address });
    }
  };
  const simple = (r: Row) => paramsOf(r.page.path).length === 0;
  // One page after the other for each person: an app may show a message ("saved", "basket is empty") on whatever
  // page its visitor opens next, and that has to be the same page on every version.
  await Promise.all(PEOPLE.map(async (who) => {
    for (const row of world.rows) if (simple(row)) await open(row, [who]);
  }));
  // Opening an item can change it ("read", "cancelled") for others too.
  for (const row of world.rows) if (!simple(row)) await open(row, PEOPLE);
  for (const [key, use] of out) {
    if (use.status < 500 || !use.address) continue;
    const answer = await world.get(key.split(" ")[0] as Who).send("GET", use.address);
    out.set(key, { ...use, ok: worked(answer), status: answer.status, text: steady(answer) });
  }
  return out;
}

/** Normal changes by the people who may make them. */
async function writing(world: World, old?: Uses): Promise<Uses> {
  const out: Uses = new Map();
  for (const row of world.rows) {
    const { page, level, sure } = row;
    if (SAFE_METHODS.has(page.method) || !sure || level === "anyone" || ENDS_SESSION.test(page.path)) continue;
    const who: "a" | "admin" = level === "admin" ? "admin" : "a";
    if (!world.has(who)) continue;
    let address = page.path;
    if (paramsOf(address).length > 0) {
      const item = await world.freshItem(address, who, who === "a" ? "b" : undefined);
      const chosen = item && item !== "shared" ? item : old?.get(`${who} ${page.id}`)?.address;
      if (!chosen) continue;
      address = chosen;
    } else if (page.method === "DELETE") continue; // would end the account
    const body = await world.bodyFor(row, world.marker(), who, address);
    const answer = await world.get(who).send(page.method, address, { body, as: world.cfg.login?.send });
    out.set(`${who} ${page.id}`, { ok: worked(answer), status: answer.status, text: "", address });
    if (address === page.path && ONLY_ONCE.test(page.path)) await world.reset();
  }
  return out;
}

/**
 * Differences that hurt. `again` is a second look at the old version: what changes
 * there by itself says nothing about the fix.
 */
export function compareUse(rows: Row[], before: Uses, again: Uses[], after: Uses): string[] {
  const out: string[] = [];
  for (const [key, old] of before) {
    const [who, ...rest] = key.split(" ");
    const id = rest.join(" ");
    const row = rows.find((r) => r.page.id === id);
    const now = after.get(key);
    if (!row) continue;
    const allowed = mayUse(row, who as Who);
    const name = NAMES[who as Who];
    if (allowed && old.ok && !now) out.push(`${id} is gone or has no item for ${name} any more`);
    else if (!now) continue;
    else if (allowed && old.ok && !now.ok) out.push(`${name} can no longer use ${id} (status ${old.status} before, ${now.status} now)`);
    else if (allowed && old.ok && old.text !== now.text && again.every((a) => a.get(key)?.text === old.text)) out.push(`${name} gets a different answer from ${id}`);
    else if (!allowed && !old.ok && now.ok) out.push(`${name} can now open ${id}, which was refused before`);
  }
  return out;
}

const changedFiles = (repoPath: string, from: string, to: string): string[] =>
  spawnSync("git", ["diff", "--name-only", from, to], { cwd: repoPath, encoding: "utf-8", windowsHide: true }).stdout.split("\n").filter(Boolean);

export async function proveFix(o: {
  repoPath: string;
  cfg: SafeConfig;
  compiler: ContextCompiler;
  say: (line: string) => void;
  /** The check that found the holes. */
  found: SecurityReport;
  cause: string;
  ref: string;
  base?: string;
}): Promise<SecurityReport> {
  const holes = o.found.findings.filter((f) => f.cause === o.cause && f.result === "HOLE PROVEN");
  if (holes.length === 0) throw new Error(`The last check has no proven hole with the cause "${o.cause}".`);
  const fix = commitOf(o.repoPath, o.ref);
  const old = proofBase(o.repoPath, o.ref, o.base)?.commit ?? commitOf(o.repoPath);
  if (old === fix) throw new Error(`${o.ref} is the same commit as the version before it; commit the fix first.`);

  const ids = new Set(holes.map((h) => `${h.check} ${h.page}`));
  const isHole = (check: { id: string }, row: Row) => ids.has(`${check.id} ${row.page.id}`);
  type Side = { findings: SecurityFinding[]; read: Uses; again: Uses; write: Uses; tests: { passed: boolean; tail: string } | null; rows: Row[]; sharesData: boolean };

  // Both versions get the same test data: filled twice, times and random keys would differ without any fix.
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "safebuddy-data-"));
  const data = path.join(temp, "filled.db");

  const side = (commit: string, name: string, old?: Side): Promise<Side> => {
    o.say(`Proof: ${name} (${commit.slice(0, 7)})`);
    return withApp({ ...o, commit, ...(old && fs.existsSync(data) ? { data } : {}) }, async (world) => {
      if (!old && fs.existsSync(world.app.filled)) fs.copyFileSync(world.app.filled, data);
      // The fix must not decide who may use a page: that stays as it was before it.
      for (const r of world.rows) Object.assign(r, (({ level, sure, why }) => ({ level, sure, why }))(old?.rows.find((l) => l.page.id === r.page.id) ?? r));
      const read = await reading(world, old?.read);
      const write = await writing(world, old?.write);
      const again = old ? read : await reading(world, read);
      await world.reset();
      const findings = await attackAll(world, (l) => o.say(`Proof: ${l}`), isHole);
      await world.app.close();
      return { findings, read, again, write, tests: await world.app.test(), rows: world.rows, sharesData: world.app.sharesData };
    });
  };

  const { before, after, again } = await (async () => {
    try {
      const before = await side(old, "the version before the fix");
      const after = await side(fix, "the version with the fix", before);
      if (after.sharesData || !o.cfg.setup) return { before, after, again: [before.again] };
      // Other tables, or a database that cannot be copied: see what differs when the old version is filled anew.
      o.say("Proof: the version before the fix once more, with new test data");
      const fresh = await withApp({ ...o, commit: old }, (world) => reading(world, before.read));
      return { before, after, again: [before.again, fresh] };
    } finally {
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  })();
  const broken = [...compareUse(before.rows, before.read, again, after.read), ...compareUse(before.rows, before.write, [before.write], after.write)];
  const { verdict, reasons } = decideFix({
    before: before.findings,
    after: after.findings,
    broken,
    testsBroke: before.tests?.passed === true && after.tests?.passed === false,
  });
  const word = (t: Side["tests"]) => (t === null ? "none" : t.passed ? "pass" : "fail");
  const touched = changedFiles(o.repoPath, old, fix).filter((f) => /(?:^|\/)(?:tests?|__tests__|spec)\/|\.(?:test|spec)\.|(?:^|\/)test_\w+\.py$|(?:safebuddy|devbuddy)\.yml$/.test(f));
  const now = new Date();
  return {
    schemaVersion: "1",
    kind: "proof",
    runId: newRunId("proof", now),
    createdAt: now.toISOString(),
    commit: fix,
    access: after.rows.map(toAccessRow),
    findings: after.findings,
    notCovered: NOT_COVERED,
    notes: [
      ...(touched.length ? [`The fix also changes ${touched.join(", ")}: a person should look at that.`] : []),
      ...(after.tests && !after.tests.passed ? [`Last lines of the tests with the fix:\n${after.tests.tail}`] : []),
    ],
    proof: { ref: o.ref, cause: o.cause, verdict, reasons, tests: `${word(before.tests)} before, ${word(after.tests)} after` },
  };
}
