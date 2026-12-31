// packages/mcp-server/dist/team.js
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "../../vendor/zod.js";
import { loadPrices, PRICES_AS_OF, requestCost } from "./prices.js";
import { readRequests } from "./report.js";
import { readSavings, storeDir, writeWhole } from "./store.js";
var DAY_MS = 864e5, count = z.number().finite().nonnegative(), weekSchema = z.strictObject({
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
  outputAfter: count
}), fileSchema = z.strictObject({
  format: z.literal("ctxbuddy-team.v1"),
  /** A name the person chose, or an id that says nothing about them. */
  who: z.string().min(1).max(60),
  pricesAsOf: z.string().max(20),
  weeks: z.array(weekSchema).max(60)
});
function mondayOf(at) {
  let d = new Date(at);
  return d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7), d.toISOString().slice(0, 10);
}
async function anonymousId() {
  let file = path.join(storeDir(), "team-id"), known = (await fs.readFile(file, "utf-8").catch(() => "")).trim();
  if (known)
    return known;
  let id = `person-${createHash("sha256").update(randomUUID()).digest("hex").slice(0, 8)}`;
  return await writeWhole(file, id), id;
}
async function exportTeamFile(options = {}) {
  let since = (options.now ?? Date.now()) - (options.days ?? 30) * DAY_MS, prices = loadPrices(), weeks = /* @__PURE__ */ new Map(), weekOf = (at) => {
    let week = mondayOf(at), w = weeks.get(week);
    return w || weeks.set(week, w = { week, chats: 0, requests: 0, sent: 0, output: 0, cost: 0, unpriced: 0, outputBefore: 0, outputAfter: 0, files: /* @__PURE__ */ new Set() }), w;
  };
  for (let r of await readRequests(since, options)) {
    let w = weekOf(r.at), cost = requestCost(r.model, r.usage, prices);
    w.requests++, w.sent += (r.usage.input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0) + (r.usage.cache_creation_input_tokens ?? 0), w.output += r.usage.output_tokens ?? 0, cost === null ? w.unpriced++ : w.cost += cost, /[\\/]subagents[\\/]/.test(r.file) || w.files.add(r.file);
  }
  for (let s of await readSavings()) {
    let at = Date.parse(s.at);
    if (!(at >= since))
      continue;
    let w = weekOf(at);
    w.outputBefore += s.before, w.outputAfter += s.after;
  }
  return {
    format: "ctxbuddy-team.v1",
    who: options.who?.trim() || await anonymousId(),
    pricesAsOf: PRICES_AS_OF,
    weeks: Array.from(weeks.values(), ({ files, ...w }) => ({ ...w, chats: files.size, cost: Math.round(w.cost * 100) / 100 })).sort((a, b) => a.week.localeCompare(b.week))
  };
}
async function readTeam(folder) {
  let problems = [], byWho = /* @__PURE__ */ new Map();
  for (let name of (await fs.readdir(folder)).filter((f) => f.endsWith(".json")).sort()) {
    let file = path.join(folder, name), raw;
    try {
      raw = JSON.parse(await fs.readFile(file, "utf-8"));
    } catch {
      problems.push(`${name}: not valid JSON`);
      continue;
    }
    let read = fileSchema.safeParse(raw);
    if (!read.success) {
      problems.push(`${name}: not a file of \`team export\``);
      continue;
    }
    let entry = { at: (await fs.stat(file)).mtimeMs, file: name, data: read.data }, other = byWho.get(read.data.who);
    other && problems.push(`${(other.at > entry.at ? entry : other).file}: an older file of ${read.data.who}`), (!other || entry.at >= other.at) && byWho.set(read.data.who, entry);
  }
  let weeks = /* @__PURE__ */ new Map();
  for (let { data } of byWho.values())
    for (let w of data.weeks) {
      let sum = weeks.get(w.week);
      if (!sum)
        weeks.set(w.week, { ...w, people: w.requests > 0 ? 1 : 0 });
      else {
        for (let key of ["chats", "requests", "sent", "output", "cost", "unpriced", "outputBefore", "outputAfter"])
          sum[key] += w[key];
        w.requests > 0 && sum.people++;
      }
    }
  return { people: byWho.size, weeks: Array.from(weeks.values()).sort((a, b) => a.week.localeCompare(b.week)), problems };
}
var n = (v) => Math.round(v).toLocaleString("en-US");
function formatTeam(r) {
  let out = [`Claude Code in this team: ${r.people} ${r.people === 1 ? "person" : "people"}`, ""];
  r.weeks.length === 0 ? out.push("No use found.") : out.push("Week of     People  Chats  Requests  Tokens for each request  Cost     Cost for each chat  Command output shortened");
  for (let w of r.weeks) {
    let less = w.outputBefore ? `${n(w.outputBefore)} -> ${n(w.outputAfter)}` : "-";
    out.push([w.week.padEnd(10), String(w.people).padStart(6), n(w.chats).padStart(5), n(w.requests).padStart(8), n(w.requests ? w.sent / w.requests : 0).padStart(23), `$${w.cost.toFixed(2)}`.padEnd(7), `$${(w.chats ? w.cost / w.chats : 0).toFixed(2)}`.padStart(18), ` ${less}`].join("  "));
  }
  return r.weeks.some((w) => w.unpriced > 0) && out.push("", "Some requests are of models without a price here, and are not in the cost."), out.push("", "Cost is at API list prices, not what a plan costs. Fewer tokens for each request is what CTXbuddy works on;", "other work in a week changes these numbers too, so compare several weeks before calling it a saving."), r.problems.length && out.push("", "Left out:", ...r.problems.map((p) => `  ${p}`)), out.join(`
`);
}
async function teamCommand(argv) {
  if (argv[0] === "export") {
    let who, file = "";
    for (let i = 1; i < argv.length; i++)
      if (argv[i] === "--name" && argv[i + 1])
        who = argv[++i];
      else if (!argv[i].startsWith("--") && !file)
        file = argv[i];
      else
        throw new Error(`team export: unexpected argument ${argv[i]}`);
    let data = await exportTeamFile({ who });
    file = path.resolve(file || `ctxbuddy-${data.who.replace(/[^\w-]+/g, "-")}.json`), await fs.writeFile(file, `${JSON.stringify(data, null, 2)}
`), console.log(`Written: ${file}
It holds sums by week for the last 30 days. No project names, no chats, no code. Look at it before you send it.`);
    return;
  }
  let folder = argv.find((a) => !a.startsWith("--"));
  if (!folder)
    throw new Error("team: name the folder with everyone's files, or use `team export` to make yours");
  let report = await readTeam(path.resolve(folder));
  console.log(argv.includes("--json") ? JSON.stringify(report, null, 2) : formatTeam(report));
}
export {
  exportTeamFile,
  formatTeam,
  readTeam,
  teamCommand
};
