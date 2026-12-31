// packages/contract/dist/index.js
import { z } from "../../vendor/zod.js";
export * from "./security.js";
var VERDICTS = ["PROVEN", "IMPROVED", "NO REAL CHANGE", "WORSE", "BROKE SOMETHING", "NOT COMPARED"], level = z.object({
  users: z.number().int().optional(),
  ratePerSecond: z.number().optional(),
  requests: z.number().int().optional(),
  p50Ms: z.number().optional(),
  p95Ms: z.number().optional(),
  p99Ms: z.number().optional(),
  avgMs: z.number().optional(),
  errors: z.number().int().optional(),
  errorsByClass: z.record(z.string(), z.number().int()).optional(),
  runId: z.string().optional()
}).passthrough(), evidencePacketSchema = z.object({
  schemaVersion: z.literal("1"),
  kind: z.enum(["diagnosis", "proof"]),
  runId: z.string().min(1),
  createdAt: z.string().datetime({ offset: !0 }),
  producer: z.string().optional(),
  fullSpeed: z.string().optional(),
  repo: z.object({ name: z.string().optional(), commit: z.string().optional(), branch: z.string().optional() }).optional(),
  endpoint: z.object({ method: z.string(), path: z.string() }),
  targetP95Ms: z.number().optional(),
  loadProfile: z.object({ levels: z.array(z.number().int()).optional(), secondsPerLevel: z.number().int().optional() }).optional(),
  levels: z.array(level).optional(),
  traceSteps: z.array(z.object({ name: z.string(), count: z.number().int().optional(), totalMs: z.number().optional() })).optional(),
  suspectedCause: z.object({ rule: z.string().optional(), text: z.string().optional(), confirmedByExperiment: z.boolean().optional() }).optional(),
  experiments: z.array(z.object({
    knob: z.string().optional(),
    value: z.union([z.string(), z.number()]).optional(),
    beforeP95Ms: z.number().optional(),
    afterP95Ms: z.number().optional(),
    result: z.string().optional()
  })).optional(),
  relatedSymbols: z.array(z.object({ file: z.string().optional(), symbol: z.string() })).optional(),
  correctness: z.object({
    baselineHash: z.string().optional(),
    sampleCount: z.number().int().optional(),
    same: z.boolean().optional(),
    summary: z.string().optional(),
    missingFields: z.array(z.string()).optional(),
    newFields: z.array(z.string()).optional(),
    rowCountChanged: z.array(z.string()).optional(),
    orderChanged: z.array(z.string()).optional(),
    valuesChanged: z.array(z.string()).optional()
  }).optional(),
  tests: z.object({ before: z.string().optional(), after: z.string().optional() }).optional(),
  verdict: z.object({
    result: z.enum(VERDICTS),
    ref: z.string().optional(),
    comparedAtUsers: z.number().int().optional(),
    beforeP95Ms: z.number().optional(),
    afterP95Ms: z.number().optional(),
    broke: z.array(z.string()).optional(),
    summary: z.string().optional(),
    lines: z.array(z.string()).optional()
  }).optional(),
  ai: z.object({
    model: z.string().optional(),
    tokensIn: z.number().int().optional(),
    tokensOut: z.number().int().optional(),
    costUsd: z.number().optional()
  }).optional()
}).passthrough();
function shortenRowCounts(text) {
  return text.replace(/\[\d+(?:, \d+){7,}\]/g, (list) => {
    let runs = [];
    for (let value of list.slice(1, -1).split(", ")) {
      let last = runs.at(-1);
      last?.value === value ? last.times++ : runs.push({ value, times: 1 });
    }
    return `[${runs.slice(0, 8).map((r) => r.times > 1 ? `${r.value} (${r.times} times)` : r.value).join(", ")}${runs.length > 8 ? ", ..." : ""}]`;
  });
}
function shortenAll(value) {
  return typeof value == "string" ? shortenRowCounts(value) : Array.isArray(value) ? value.map(shortenAll) : value && typeof value == "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shortenAll(v)])) : value;
}
function parseEvidencePacket(input) {
  let value = input;
  if (typeof input == "string")
    try {
      value = JSON.parse(input);
    } catch (e) {
      return { ok: !1, error: `not JSON: ${e.message}` };
    }
  let r = evidencePacketSchema.safeParse(value);
  return r.success ? { ok: !0, packet: shortenAll(r.data) } : {
    ok: !1,
    error: r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
  };
}
function seedSymbols(p) {
  let out = [], add = (s) => {
    let t = s?.trim();
    t && !out.includes(t) && out.push(t);
  };
  for (let s of p.relatedSymbols ?? [])
    add(s.symbol);
  let steps = [...p.traceSteps ?? []].sort((a, b) => (b.count ?? 0) - (a.count ?? 0));
  for (let s of steps) {
    add(s.name);
    let last = s.name.split(/[.#:]/).pop();
    last && last !== s.name && add(last);
  }
  return out;
}
function taskFromPacket(p) {
  let ep = `${p.endpoint.method} ${p.endpoint.path}`, top = (p.levels ?? []).slice().sort((a, b) => load(b) - load(a))[0], parts = [`Make ${ep} faster without changing its responses.`];
  if (top?.p95Ms !== void 0) {
    let at = top.users !== void 0 ? `${top.users} users` : `${top.ratePerSecond} requests/s`;
    parts.push(`p95 is ${Math.round(top.p95Ms)} ms at ${at}`);
  }
  p.targetP95Ms !== void 0 && parts.push(`target ${p.targetP95Ms} ms`), p.suspectedCause?.text && parts.push(`suspected cause: ${p.suspectedCause.text}`);
  let repeated = (p.traceSteps ?? []).filter((s) => (s.count ?? 0) > 1).map((s) => `${s.count} x ${s.name}`);
  return repeated.length && parts.push(`repeated calls per request: ${repeated.slice(0, 3).join(", ")}`), parts.join("; ") + ".";
}
var load = (l) => l.users ?? l.ratePerSecond ?? 0;
function worstP95(p) {
  return (p.levels ?? []).slice().sort((a, b) => load(b) - load(a))[0]?.p95Ms;
}
function packetsFromRateReport(report, opts) {
  let levels = report?.measured?.levels ?? [], goal = typeof report?.target?.goalP95Ms == "number" ? report.target.goalP95Ms : void 0, pages = report?.pagesTested ?? [], out = [];
  for (let page of pages) {
    let sp = page.indexOf(" "), method = sp > 0 ? page.slice(0, sp) : "GET", path = sp > 0 ? page.slice(sp + 1) : page, pl = levels.flatMap((lv) => {
      let pr = (lv.pages ?? []).find((x) => x.page === page);
      return pr ? [{ ratePerSecond: lv.offeredPerSecond, requests: pr.requests, errors: pr.errors, p95Ms: pr.p95Ms }] : [];
    }), packet = {
      schemaVersion: "1",
      kind: "diagnosis",
      runId: opts.runId,
      createdAt: opts.createdAt,
      producer: "devbuddy test",
      fullSpeed: typeof report?.fullSpeed == "string" ? report.fullSpeed : void 0,
      repo: opts.repo,
      endpoint: { method, path },
      targetP95Ms: goal,
      levels: pl,
      suspectedCause: report?.verdict?.text ? { text: String(report.verdict.text) } : void 0
    }, r = parseEvidencePacket(packet);
    r.ok && out.push(r.packet);
  }
  return out;
}
export {
  VERDICTS,
  evidencePacketSchema,
  packetsFromRateReport,
  parseEvidencePacket,
  seedSymbols,
  taskFromPacket,
  worstP95
};
