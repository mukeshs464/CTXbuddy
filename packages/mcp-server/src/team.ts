/**
 * `ctx-compile team`: what a team spends on Claude Code, without anyone's chats leaving their computer.
 *
 * Everyone exports a small file with sums by week, and one person adds the files up. A file never
 * holds a project's name, a path, a prompt or code; the person's name only when they give one.
 */
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { loadPrices, PRICES_AS_OF, requestCost } from "./prices.js";
import { readRequests } from "./report.js";
import { readSavings, storeDir, writeWhole } from "./store.js";

const DAY_MS = 86_400_000;
const count = z.number().finite().nonnegative();
const weekSchema = z.strictObject({
  /** The Monday it starts on. */
  week: z.string().regex(/^\d{4}-\d\d-\d\d$/),
  chats: count,
  requests: count,
  /** Everything sent to the model, over all requests. */
  sent: count,
  output: count,
  /** At API list prices; requests of a model without a price are left out and counted. */
  cost: count,
  unpriced: count,
  /** Tokens of command output before and after CTXbuddy shortened it. */
  outputBefore: count,
  outputAfter: count,
});
export type TeamWeek = z.infer<typeof weekSchema>;
const fileSchema = z.strictObject({
  format: z.literal("ctxbuddy-team.v1"),
  /** A name the person chose, or an id that says nothing about them. */
  who: z.string().min(1).max(60),
  pricesAsOf: z.string().max(20),
  weeks: z.array(weekSchema).max(60),
});
export type TeamFile = z.infer<typeof fileSchema>;

function mondayOf(at: number): string {
  const d = new Date(at);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Made once and by chance, so the same person is not counted twice and cannot be named by it. */
async function anonymousId(): Promise<string> {
  const file = path.join(storeDir(), "team-id");
  const known = (await fs.readFile(file, "utf-8").catch(() => "")).trim();
  if (known) return known;
  const id = `person-${createHash("sha256").update(randomUUID()).digest("hex").slice(0, 8)}`;
  await writeWhole(file, id);
  return id;
}

export async function exportTeamFile(options: { who?: string; days?: number; home?: string; now?: number } = {}): Promise<TeamFile> {
  const since = (options.now ?? Date.now()) - (options.days ?? 30) * DAY_MS;
  const prices = loadPrices();
  const weeks = new Map<string, TeamWeek & { files: Set<string> }>();
  const weekOf = (at: number) => {
    const week = mondayOf(at);
    let w = weeks.get(week);
    if (!w) weeks.set(week, (w = { week, chats: 0, requests: 0, sent: 0, output: 0, cost: 0, unpriced: 0, outputBefore: 0, outputAfter: 0, files: new Set() }));
    return w;
  };
  for (const r of await readRequests(since, options)) {
    const w = weekOf(r.at);
    const cost = requestCost(r.model, r.usage, prices);
    w.requests++;
    w.sent += (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0);
    w.output += r.usage.output_tokens ?? 0;
    if (cost === null) w.unpriced++;
    else w.cost += cost;
    if (!/[\\/]subagents[\\/]/.test(r.file)) w.files.add(r.file);
  }
  for (const s of await readSavings()) {
    const at = Date.parse(s.at);
    if (!(at >= since)) continue;
    const w = weekOf(at);
    w.outputBefore += s.before;
    w.outputAfter += s.after;
  }
  return {
    format: "ctxbuddy-team.v1",
    who: options.who?.trim() || (await anonymousId()),
    pricesAsOf: PRICES_AS_OF,
    weeks: Array.from(weeks.values(), ({ files, ...w }) => ({ ...w, chats: files.size, cost: Math.round(w.cost * 100) / 100 })).sort((a, b) => a.week.localeCompare(b.week)),
  };
}

export interface TeamReport {
  people: number;
  weeks: Array<TeamWeek & { people: number }>;
  /** Files that were left out, and why. */
  problems: string[];
}

export async function readTeam(folder: string): Promise<TeamReport> {
  const problems: string[] = [];
  const byWho = new Map<string, { at: number; file: string; data: TeamFile }>();
  for (const name of (await fs.readdir(folder)).filter((f) => f.endsWith(".json")).sort()) {
    const file = path.join(folder, name);
    let raw: unknown;
    try {
      raw = JSON.parse(await fs.readFile(file, "utf-8"));
    } catch {
      problems.push(`${name}: not valid JSON`);
      continue;
    }
    const read = fileSchema.safeParse(raw);
    if (!read.success) {
      problems.push(`${name}: not a file of \`team export\``);
      continue;
    }
    // Two files of one person hold the same weeks: only the newer one counts.
    const entry = { at: (await fs.stat(file)).mtimeMs, file: name, data: read.data };
    const other = byWho.get(read.data.who);
    if (other) problems.push(`${(other.at > entry.at ? entry : other).file}: an older file of ${read.data.who}`);
    if (!other || entry.at >= other.at) byWho.set(read.data.who, entry);
  }
  const weeks = new Map<string, TeamWeek & { people: number }>();
  for (const { data } of byWho.values()) {
    for (const w of data.weeks) {
      const sum = weeks.get(w.week);
      if (!sum) weeks.set(w.week, { ...w, people: w.requests > 0 ? 1 : 0 });
      else {
        for (const key of ["chats", "requests", "sent", "output", "cost", "unpriced", "outputBefore", "outputAfter"] as const) sum[key] += w[key];
        if (w.requests > 0) sum.people++;
      }
    }
  }
  return { people: byWho.size, weeks: Array.from(weeks.values()).sort((a, b) => a.week.localeCompare(b.week)), problems };
}

const n = (v: number) => Math.round(v).toLocaleString("en-US");

export function formatTeam(r: TeamReport): string {
  const out = [`Claude Code in this team: ${r.people} ${r.people === 1 ? "person" : "people"}`, ""];
  if (r.weeks.length === 0) out.push("No use found.");
  else out.push("Week of     People  Chats  Requests  Tokens for each request  Cost     Cost for each chat  Command output shortened");
  for (const w of r.weeks) {
    const less = w.outputBefore ? `${n(w.outputBefore)} -> ${n(w.outputAfter)}` : "-";
    out.push(
      [w.week.padEnd(10), String(w.people).padStart(6), n(w.chats).padStart(5), n(w.requests).padStart(8), n(w.requests ? w.sent / w.requests : 0).padStart(23), `$${w.cost.toFixed(2)}`.padEnd(7), `$${(w.chats ? w.cost / w.chats : 0).toFixed(2)}`.padStart(18), ` ${less}`].join("  ")
    );
  }
  if (r.weeks.some((w) => w.unpriced > 0)) out.push("", "Some requests are of models without a price here, and are not in the cost.");
  out.push(
    "",
    "Cost is at API list prices, not what a plan costs. Fewer tokens for each request is what CTXbuddy works on;",
    "other work in a week changes these numbers too, so compare several weeks before calling it a saving."
  );
  if (r.problems.length) out.push("", "Left out:", ...r.problems.map((p) => `  ${p}`));
  return out.join("\n");
}

export async function teamCommand(argv: string[]): Promise<void> {
  if (argv[0] === "export") {
    let who: string | undefined;
    let file = "";
    for (let i = 1; i < argv.length; i++) {
      if (argv[i] === "--name" && argv[i + 1]) who = argv[++i];
      else if (!argv[i].startsWith("--") && !file) file = argv[i];
      else throw new Error(`team export: unexpected argument ${argv[i]}`);
    }
    const data = await exportTeamFile({ who });
    file = path.resolve(file || `ctxbuddy-${data.who.replace(/[^\w-]+/g, "-")}.json`);
    await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`);
    console.log(`Written: ${file}\nIt holds sums by week for the last 30 days. No project names, no chats, no code. Look at it before you send it.`);
    return;
  }
  const folder = argv.find((a) => !a.startsWith("--"));
  if (!folder) throw new Error("team: name the folder with everyone's files, or use `team export` to make yours");
  const report = await readTeam(path.resolve(folder));
  console.log(argv.includes("--json") ? JSON.stringify(report, null, 2) : formatTeam(report));
}
