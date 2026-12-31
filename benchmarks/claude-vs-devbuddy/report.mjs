/** From the runs to a table and one sentence per comparison. */
import { TASKS } from "./shop.mjs";
import { SIDES } from "./sides.mjs";

const median = (values) => {
  const v = values.filter((n) => typeof n === "number").sort((a, b) => a - b);
  return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.ceil((v.length - 1) / 2)]) / 2 : null;
};

const choose = (n, k) => {
  let c = 1;
  for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
  return c;
};

/**
 * How likely is a difference this big if the two sides are equally good? Exact, ticket by ticket
 * (Fisher's test over all tickets), because some tickets are easier than others.
 * `tickets`: [{ a: right of side a, runsA, b: right of side b, runsB }]
 */
export function chance(tickets) {
  let spread = new Map([[0, 1]]);
  for (const { a, runsA, b, runsB } of tickets) {
    const right = a + b;
    const next = new Map();
    for (let x = Math.max(0, right - runsB); x <= Math.min(runsA, right); x++) {
      const p = (choose(runsA, x) * choose(runsB, right - x)) / choose(runsA + runsB, right);
      for (const [sum, q] of spread) next.set(sum + x, (next.get(sum + x) ?? 0) + p * q);
    }
    spread = next;
  }
  const seen = spread.get(tickets.reduce((n, t) => n + t.a, 0));
  return [...spread.values()].filter((p) => p <= seen * (1 + 1e-9)).reduce((n, p) => n + p, 0);
}

/** DevBuddy against another side, only on the tickets that both have done. Two comparisons, so each needs 1 in 40. */
export function compare(runs, other, side = "devbuddy") {
  const tickets = TASKS.flatMap(({ name }) => {
    const [a, b] = [side, other].map((s) => runs.filter((r) => r.task === name && r.side === s));
    return a.length && b.length ? [{ a: a.filter((r) => r.right).length, runsA: a.length, b: b.filter((r) => r.right).length, runsB: b.length }] : [];
  });
  if (tickets.length === 0) return null;
  const share = (right, all) => tickets.reduce((n, t) => n + t[right], 0) / tickets.reduce((n, t) => n + t[all], 0);
  const p = chance(tickets);
  // Even if one side had every run right and the other none, could these few runs show it?
  const enough = chance(tickets.map((t) => ({ ...t, a: t.runsA, b: 0 }))) < 0.025;
  const [mine, theirs] = [share("a", "runsA"), share("b", "runsB")];
  return { mine, theirs, p, verdict: p < 0.025 ? (mine > theirs ? "BETTER" : "WORSE") : enough ? "NO CLEAR DIFFERENCE" : "TOO FEW RUNS" };
}

const table = (rows) => {
  const width = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)));
  const line = (r) => `| ${r.map((c, i) => String(c).padEnd(width[i])).join(" | ")} |`;
  return [line(rows[0]), `|${width.map((w) => "-".repeat(w + 2)).join("|")}|`, ...rows.slice(1).map(line)].join("\n");
};

export function summary(runs) {
  const counted = runs.filter((r) => !r.peeked);
  const sides = Object.keys(SIDES).filter((s) => counted.some((r) => r.side === s));
  if (sides.length === 0) return "No runs yet.";
  const of = (s) => counted.filter((r) => r.side === s);
  const n = (s, test) => `${of(s).filter(test).length} of ${of(s).length}`;
  const mid = (s, key, show) => {
    const m = median(of(s).map((r) => r[key]));
    return m === null ? "-" : show(m);
  };
  const whole = table([
    ["", ...sides.map((s) => SIDES[s].title)],
    ["Right result", ...sides.map((s) => n(s, (r) => r.right))],
    ["Broke something", ...sides.map((s) => n(s, (r) => ["BROKE SOMETHING", "DOES NOT START"].includes(r.verdict)))],
    ["Said \"fixed\", but was not", ...sides.map((s) => n(s, (r) => r.falseClaim))],
    ["Tokens sent, middle run", ...sides.map((s) => mid(s, "sent", (v) => Math.round(v).toLocaleString("en-US")))],
    ["Cost at API prices, middle run", ...sides.map((s) => mid(s, "cost", (v) => `$${v.toFixed(2)}`))],
    ["Minutes, middle run", ...sides.map((s) => mid(s, "minutes", (v) => v.toFixed(1)))],
  ]);
  const tickets = table([
    ["Ticket", ...sides.map((s) => SIDES[s].title)],
    ...TASKS.filter((t) => counted.some((r) => r.task === t.name)).map((t) => [t.name, ...sides.map((s) => of(s).filter((r) => r.task === t.name).map((r) => (r.right ? "right" : r.verdict === "STILL FINE" ? "wrong claim" : r.verdict.toLowerCase())).join(", ") || "-")]),
  ]);
  const lines = sides.filter((s) => s !== "devbuddy").flatMap((other) => {
    const c = sides.includes("devbuddy") ? compare(counted, other) : null;
    const percent = (v) => `${Math.round(v * 100)}%`;
    return c ? [`DevBuddy against "${SIDES[other].title}": ${c.verdict}. ${percent(c.mine)} right against ${percent(c.theirs)}; a difference this big comes by chance in ${percent(c.p)} of cases.`] : [];
  });
  const unused = of("devbuddy").filter((r) => !Object.keys(r.tools ?? {}).some((t) => t.startsWith("mcp__devbuddy__"))).length;
  const notes = [
    ...(unused ? [`In ${unused} of the DevBuddy runs, Claude never used a DevBuddy tool. They count all the same.`] : []),
    ...(runs.length > counted.length ? [`${runs.length - counted.length} left out: Claude looked into the folder with the answers.`] : []),
    `Model: ${[...new Set(counted.flatMap((r) => r.models ?? []))].join(", ") || "unknown"}.`,
  ];
  return [whole, tickets, lines.join("\n"), notes.join("\n")].filter(Boolean).join("\n\n");
}
