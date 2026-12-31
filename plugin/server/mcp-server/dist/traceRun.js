// packages/mcp-server/dist/traceRun.js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEvidencePacket } from "../../contract/dist/index.js";
import { sampleAddress } from "./appConfig.js";
import { appEnv } from "./appRun.js";
import { ensurePerfDir } from "./devbuddy.js";
import { answers, startSession } from "./safebuddy/appSession.js";
import { readJsonLines } from "./store.js";
var HERE = path.dirname(fileURLToPath(import.meta.url)), NODE_HOOK = path.join(HERE, "traceHook.js"), PYTHON_HOOK_DIR = path.join(HERE, "..", "python"), REQUESTS = 3, REPEATED = 10;
function traceable(cfg) {
  return !cfg.local || !cfg.command ? null : /\b(?:python[\d.]*|uvicorn|gunicorn|hypercorn|flask|fastapi)\b/.test(cfg.command) ? "python" : fs.existsSync(path.join(cfg.appDir, "package.json")) ? "node" : null;
}
async function tracePages(cfg, repoPath, pages, runId) {
  let traces = /* @__PURE__ */ new Map(), paths = pages.flatMap((page) => {
    let address = page.startsWith("GET ") ? sampleAddress(cfg, page) : null;
    return address === null ? [] : [{ page, address }];
  });
  if (paths.length === 0 || !cfg.command)
    return traces;
  let dir = ensurePerfDir(repoPath, "traces"), out = path.join(dir, `${runId}.jsonl`), env = appEnv(cfg), hook = traceable(cfg) === "python" ? { PYTHONPATH: [PYTHON_HOOK_DIR, env.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONDONTWRITEBYTECODE: "1" } : { NODE_OPTIONS: `${env.NODE_OPTIONS ?? ""} --import=${pathToFileURL(NODE_HOOK).href}`.trim() }, stop = await startSession({
    command: cfg.command,
    cwd: cfg.appDir,
    env: { ...env, ...hook, CTX_TRACE_FILE: out, CTX_TRACE_ROOT: cfg.appDir },
    health: cfg.baseUrl + cfg.healthPath,
    readyTimeoutSeconds: cfg.readyTimeoutSeconds
  });
  try {
    for (let [i, { address }] of paths.entries()) {
      await answers(cfg.baseUrl + address, {}, 3e4);
      for (let n = 0; n < REQUESTS; n++)
        await answers(cfg.baseUrl + address, { headers: { "x-ctx-trace": String(i) } }, 3e4);
    }
  } finally {
    await stop();
  }
  let lines = await readJsonLines(out), reason = lines.find((l) => l.note)?.note;
  if (reason)
    throw new Error(reason);
  for (let [i, { page }] of paths.entries()) {
    let mine = lines.filter((l) => l.id === String(i) && l.status < 400).sort((a, b) => a.ms - b.ms);
    mine.length > 0 && traces.set(page, mine[Math.floor(mine.length / 2)]);
  }
  if (traces.size === 0 && traceable(cfg) === "python")
    throw new Error("only Flask, Starlette and FastAPI apps can be traced");
  return traces;
}
var ms = (n) => `${Math.round(n)} ms`;
function findCause(trace, looped) {
  let at = (name) => {
    let l = looped.find((c) => c.name === name.split(".").pop());
    return l ? `, called in the loop at ${l.filePath}:${l.line}` : "";
  };
  if (trace) {
    let heavy = trace.steps.filter((s) => s.totalMs >= trace.ms * 0.4).sort((a, b) => +!!b.file - +!!a.file || b.totalMs - a.totalMs), many = heavy.filter((s) => s.count >= REPEATED), repeated = many.filter((s) => !!s.file == !!many[0].file && s.totalMs >= many[0].totalMs * 0.8).sort((a, b) => a.count - b.count || b.totalMs - a.totalMs)[0];
    if (repeated) {
      let how = repeated.maxActive === 1 ? "one after another" : `up to ${repeated.maxActive} at a time`, time = repeated.maxActive === 1 ? `, ${ms(repeated.totalMs)} of the ${ms(trace.ms)}` : "", owner = repeated.file ? repeated : heavy.filter((s) => s.file).sort((a, b) => a.totalMs - b.totalMs)[0], from = owner && owner !== repeated ? `, from ${owner.name} (${owner.file})` : "";
      return {
        rule: "repeated-call",
        text: `${repeated.name}${repeated.file ? ` (${repeated.file})` : ""} ran ${repeated.count} times in one request, ${how}${time}${from}${at(repeated.name)}. Load the data in one call instead.`,
        symbols: owner ? [{ file: owner.file, symbol: owner.name }] : []
      };
    }
    let counted = looped.flatMap((l) => {
      let c = trace.calls.find((x) => x.name === l.name && x.count >= REPEATED);
      return c ? [{ ...l, count: c.count, file: c.file }] : [];
    })[0];
    if (counted)
      return {
        rule: "repeated-call",
        text: `${counted.name} (${counted.file}) ran ${counted.count} times in one request, called in the loop at ${counted.filePath}:${counted.line}. The count is measured, its time is not. Load the data in one call instead.`,
        symbols: [{ file: counted.file, symbol: counted.name }]
      };
    let slow = heavy.filter((s) => s.totalMs >= trace.ms * 0.5).sort((a, b) => a.totalMs - b.totalMs)[0];
    if (slow)
      return {
        rule: "slow-function",
        text: `Most of the time is in ${slow.name}${slow.file ? ` (${slow.file})` : ""}: ${ms(slow.totalMs)} of the ${ms(trace.ms)} of one request${slow.count > 1 ? `, ${slow.count} calls` : ""}.`,
        symbols: slow.file ? [{ file: slow.file, symbol: slow.name }] : []
      };
  }
  let loop = looped[0];
  return loop ? {
    rule: "loop-in-code",
    text: `Possible cause, read from the code and not measured: ${loop.call} is called in the loop at ${loop.filePath}:${loop.line}.`,
    symbols: [{ symbol: loop.name }]
  } : null;
}
var MAX_STEPS = 12;
function addTrace(packet, trace, looped) {
  let worst = Math.max(0, ...(packet.levels ?? []).map((l) => l.p95Ms ?? 0)), failed = (packet.levels ?? []).some((l) => (l.errors ?? 0) > 0), fine = packet.targetP95Ms !== void 0 && worst > 0 && worst <= packet.targetP95Ms && !failed, cause = fine ? null : findCause(trace, looped), result = packet.suspectedCause?.text, loadLine = result && !result.startsWith("Unknown") ? ` Load test: ${result}` : "";
  return {
    ...packet,
    ...fine ? { suspectedCause: { rule: "within-goal", text: `Within the goal: p95 at most ${ms(worst)}.` } } : {},
    ...trace && trace.steps.length > 0 ? {
      traceSteps: [...trace.steps].sort((a, b) => b.totalMs - a.totalMs).slice(0, MAX_STEPS).map((s) => ({ name: s.name, count: s.count, totalMs: Number(s.totalMs.toFixed(1)) }))
    } : {},
    ...cause ? { suspectedCause: { rule: cause.rule, text: cause.text + loadLine }, relatedSymbols: cause.symbols } : {}
  };
}
async function explainPackets(compiler, repoPath, cfg, files, runId) {
  let packets = files.flatMap((f) => {
    let file = path.join(repoPath, f), read = parseEvidencePacket(fs.readFileSync(file, "utf-8"));
    return read.ok ? [{ file, packet: read.packet }] : [];
  }), note, traces = /* @__PURE__ */ new Map();
  if (traceable(cfg))
    try {
      let pages = packets.map(({ packet: p }) => `${p.endpoint.method} ${p.endpoint.path}`);
      traces = await tracePages(cfg, repoPath, pages, runId);
      let unknown = pages.filter((p) => p.startsWith("GET ") && sampleAddress(cfg, p) === null);
      unknown.length > 0 && (note = `not traced: ${unknown.join(", ")}. Give an id that exists under pages.samples in devbuddy.yml, like samples: {id: "7"}`);
    } catch (e) {
      note = `the slow function was not traced: ${e.message}`;
    }
  for (let { file, packet } of packets) {
    let { method, path: page } = packet.endpoint, looped = await compiler.findLoopedCalls(cfg.appDir, method, page).catch(() => []), next = addTrace(packet, traces.get(`${method} ${page}`), looped);
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}
`, "utf-8");
  }
  return note;
}
export {
  addTrace,
  explainPackets,
  findCause,
  tracePages,
  traceable
};
