// packages/mcp-server/dist/perfTools.js
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ContextCompiler } from "../../compiler/dist/index.js";
import { z } from "../../vendor/zod.js";
import { appCommand, configForRun, readAppConfig, sampleAddress } from "./appConfig.js";
import { addNote, askToApprove, checkApproval, CLI_PATH, diagnoseArgs, ensurePerfDir, JobManager, locateJar, locateRunnerJar, noJar, normalizePage, packetWarnings, proveArgs, readEvidence, scanArgs, sustainArgs, writeDiagnosisPackets } from "./devbuddy.js";
import { copyAt, proofBase } from "./proofBase.js";
import { waitForQuiet } from "./quiet.js";
import { storeDir } from "./store.js";
import { explainPackets } from "./traceRun.js";
var text = (t, isError = !1) => ({ content: [{ type: "text", text: t }], ...isError ? { isError } : {} });
function shortPacket(p) {
  let load = (l) => `${l.users !== void 0 ? `${l.users} users` : `${l.ratePerSecond}/s`}: p95 ${l.p95Ms} ms${l.errors ? `, ${l.errors} of ${l.requests} failed` : ""}`, { schemaVersion: _v, runId: _r, producer: _p, repo: _repo, createdAt: _c, endpoint, levels, ...rest } = p;
  return { page: `${endpoint.method} ${endpoint.path}`, ...levels ? { load: levels.map(load) } : {}, ...rest };
}
function jobView(job, tail = 12) {
  return {
    jobId: job.id,
    kind: job.kind,
    label: job.label,
    state: job.state,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    exitCode: job.exitCode,
    note: job.note,
    // DevBuddy marks proof progress with "Proof: "; keep those plus the tail.
    progress: job.lines.filter((l) => l.startsWith("Proof: ")).slice(-15),
    lastLines: job.lines.slice(-tail),
    evidence: job.evidence
  };
}
function graphFile(repoPath) {
  let id = createHash("sha1").update(path.resolve(repoPath).toLowerCase()).digest("hex").slice(0, 16), dir = path.join(storeDir(), "graphs");
  return fs.mkdirSync(dir, { recursive: !0 }), path.join(dir, `${id}.rl`);
}
function uncommitted(repoPath) {
  let git = spawnSync("git", ["status", "--porcelain"], { cwd: repoPath, encoding: "utf-8", windowsHide: !0 });
  if (git.status !== 0)
    return "prove_fix compares two commits, so the project must be a git repository with the fix on a branch.";
  let files = git.stdout.split(`
`).filter(Boolean).map((l) => l.slice(3));
  if (files.length === 0)
    return null;
  let more = files.length > 5 ? ` and ${files.length - 5} more` : "";
  return `The folder has uncommitted changes (${files.slice(0, 5).join(", ")}${more}). prove_fix compares two commits, so these changes would not be tested: commit or stash them first.`;
}
function registerPerfTools(server, jobs = new JobManager(void 0, void 0, void 0, waitForQuiet), jarFinder = () => locateJar(), compiler = new ContextCompiler()) {
  return server.tool("sustain", 'Can one page sustain N users? Use it for questions like "can the orders page handle 10000 users?". DevBuddy builds and starts the app from devbuddy.yml on this machine, warms it up, sends the requests that many people make (one click every 10 seconds each) at a fixed rate, measures twice, and answers CAN, CANNOT or NOT KNOWN with the likely cause. Measured by code, no AI: report its answer and reason as they are, and never turn NOT KNOWN into a yes or no. GET pages only, never pages that call a real payment or e-mail service. Background job of 2 to 5 minutes; poll job_status. Needs an approval covering the page.', {
    repoPath: z.string().describe("Absolute path to the app's repository"),
    endpoint: z.string().describe('The page with a real address, like "GET /orders/7"'),
    users: z.number().int().min(1).max(1e9).describe("How many people use the app at the same time"),
    targetP95Ms: z.number().positive().max(6e4).optional().describe("The slowest 5% must answer within this; default: from the config"),
    configPath: z.string().default("devbuddy.yml").describe("DevBuddy config, relative to repoPath")
  }, async ({ repoPath, endpoint, users, targetP95Ms, configPath }) => {
    let jar = jarFinder();
    if (!jar)
      return text(noJar(), !0);
    let page = normalizePage(endpoint);
    if (!page.startsWith("GET "))
      return text(`${page} may create or change data on every request, so only GET pages can be tested this way.`, !0);
    if (/[{}<>]|\/:/.test(page))
      return text(`Give a real address instead of ${page}, for example with an id that exists.`, !0);
    let refusal = await checkApproval(repoPath, [page]);
    if (refusal)
      return text(refusal, !0);
    try {
      readAppConfig(path.resolve(repoPath, configPath));
    } catch (e) {
      return text(e.message, !0);
    }
    let args = sustainArgs(jar, { repoPath, configPath, page, users, targetP95Ms }), job = jobs.start("sustain", repoPath, `${page} with ${users} users`, args);
    return text(JSON.stringify({ jobId: job.id, state: job.state, poll: "job_status" }));
  }), server.tool("diagnose", "Run DevBuddy's deterministic load test (no AI) on the app described by devbuddy.yml, on this machine only. Set `users` to choose how many simulated users it steps up to. Starts a background job and returns its jobId; poll job_status. Writes one evidence packet per endpoint to .perf/evidence, with the likely cause: on Node and Python (3.12+, Flask or FastAPI) it traces a few requests and names the function that ran too often or too long. Needs an approval in .perf/approval.json.", {
    repoPath: z.string().describe("Absolute path to the app's repository (where .perf/ lives)"),
    configPath: z.string().default("devbuddy.yml").describe("DevBuddy config, relative to repoPath"),
    users: z.number().int().min(1).max(1e4).optional().describe("Step up to this many simulated users (load.targetUsers); default: the config's value")
  }, async ({ repoPath, configPath, users }) => {
    let jar = jarFinder();
    if (!jar)
      return text(noJar(), !0);
    let refusal = await diagnoseApproval(repoPath);
    if (refusal)
      return text(refusal, !0);
    let runId = `diag-${(/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}`, reportDir = ensurePerfDir(repoPath, path.join("reports", runId)), cfg, runConfig = path.join(ensurePerfDir(repoPath, "configs"), `${runId}.yml`);
    try {
      cfg = readAppConfig(path.resolve(repoPath, configPath)), fs.writeFileSync(runConfig, configForRun(cfg.file, CLI_PATH, users), "utf-8");
    } catch (e) {
      return text(e.message, !0);
    }
    let label = `diagnose ${configPath}${users !== void 0 ? ` up to ${users} users` : ""}`, args = diagnoseArgs(jar, { repoPath, configPath: runConfig }, reportDir), job = jobs.start("diagnose", repoPath, label, args, async (j) => {
      if (j.exitCode !== 0)
        return;
      let files = await writeDiagnosisPackets(repoPath, reportDir, runId);
      j.evidence.push(...files), j.lines.push("Looking for the cause: a few traced requests and the code behind each page.");
      let note = await explainPackets(compiler, repoPath, cfg, files, runId);
      note && addNote(j, note);
    });
    return text(JSON.stringify({ jobId: job.id, state: job.state, poll: "job_status" }));
  }), server.tool("prove_fix", "Prove a fix with DevBuddy (steps through 10, 25, 50 and 100 users; DevBuddy's --prove has no option to change that yet): builds the before and after (git ref) in separate worktrees, runs the tests and the same step-up load on both, compares responses (values, row counts, order) and returns a code-computed verdict: PROVEN, IMPROVED, NO REAL CHANGE, WORSE or BROKE SOMETHING. The rest is read from devbuddy.yml, so repoPath, endpoint and ref are enough. It compares with the open commit or, when the fix itself is open, the commit where it left the main branch, so there is no need to switch branches. The code map and the packages of each copy are made automatically. Background job; poll job_status. Needs an approval covering the endpoint and a folder without uncommitted changes.", {
    repoPath: z.string().describe("Absolute path to the app's repository"),
    endpoint: z.string().describe('The page to prove, like "POST /checkout" or "GET /orders/{id}"; the id comes from samples in devbuddy.yml'),
    ref: z.string().describe("Branch or commit with the fix, like fix/batch-query"),
    base: z.string().optional().describe("Branch or commit to compare with; only needed when the default is not the version you want"),
    configPath: z.string().default("devbuddy.yml").describe("DevBuddy config, relative to repoPath"),
    graph: z.string().optional().describe("DevBuddy code graph (.rl); default: made for this run"),
    baseUrl: z.string().optional().describe("Where the app answers; default: localhost and the config's port"),
    appStart: z.string().optional().describe("Command that starts the app in each copy; default: from the config"),
    appReadyPath: z.string().optional().describe("Health path to wait for; default: from the config"),
    appReadyLog: z.string().optional().describe("Text in the app's log that means it is really ready (use it when the app answers before its data is loaded)"),
    testCmd: z.string().optional().describe("Test command run before and after; default: from the config"),
    targetP95Ms: z.number().positive().optional().describe("p95 goal in ms; default: from the config"),
    body: z.string().optional().describe('JSON request body for POST/PUT pages, like {"cartId":1}')
  }, async (input) => {
    let jar = jarFinder();
    if (!jar)
      return text(noJar(), !0);
    let cfg = null;
    try {
      cfg = readAppConfig(path.resolve(input.repoPath, input.configPath));
    } catch (e) {
      if (!input.baseUrl || !input.appStart)
        return text(e.message, !0);
    }
    let sub = cfg ? path.relative(path.resolve(input.repoPath), cfg.appDir).replace(/\\/g, "/") : "", page = normalizePage(input.endpoint), baseUrl = input.baseUrl ?? cfg.baseUrl;
    if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(baseUrl))
      return text("baseUrl must be on this machine (localhost / 127.0.0.1); DevBuddy only sends load to loopback.", !0);
    let refusal = await checkApproval(input.repoPath, [input.endpoint]);
    if (refusal)
      return text(refusal, !0);
    let bodyFile = cfg?.bodies[page];
    if (input.body !== void 0) {
      try {
        JSON.parse(input.body);
      } catch {
        return text("body must be valid JSON", !0);
      }
      bodyFile = path.join(ensurePerfDir(input.repoPath, "bodies"), `${Date.now()}.json`), fs.writeFileSync(bodyFile, input.body, "utf-8");
    }
    if (page.includes("{")) {
      let address = sampleAddress({ samples: cfg?.samples ?? {} }, page);
      if (!address)
        return text(`${page} needs an id that exists. Put it under pages in devbuddy.yml, like samples: {id: "7"}, or give the endpoint with the id in it.`, !0);
      page = `${page.slice(0, page.indexOf(" "))} ${address}`;
    }
    let args, prepare, before, copy;
    try {
      let dirty = input.graph ? null : uncommitted(input.repoPath);
      if (dirty)
        return text(dirty, !0);
      let runner = input.graph ? null : locateRunnerJar(jar), graph = input.graph ?? graphFile(input.repoPath);
      prepare = runner ? scanArgs(runner, path.resolve(input.repoPath), page, graph) : void 0, args = proveArgs(jar, {
        repoPath: input.repoPath,
        ref: input.ref,
        page,
        graph,
        baseUrl,
        appStart: input.appStart ?? appCommand(CLI_PATH, "start-app", cfg.file, sub),
        appReadyPath: input.appReadyPath ?? (input.appStart ? void 0 : cfg?.healthPath),
        appReadyLog: input.appReadyLog ?? (input.appStart ? void 0 : cfg?.logLine),
        // A copy first installs its packages, so give it longer than the config does.
        appReadyTimeoutS: input.appStart || !cfg ? void 0 : Math.max(cfg.readyTimeoutSeconds, 300),
        testCmd: input.testCmd ?? (cfg?.testCommand ? appCommand(CLI_PATH, "test-app", cfg.file, sub) : void 0),
        targetP95Ms: input.targetP95Ms ?? cfg?.targetP95Ms,
        bodyFile
      }), before = proofBase(input.repoPath, input.ref, input.base), before && (copy = copyAt(input.repoPath, before.commit));
    } catch (e) {
      return text(e.message, !0);
    }
    let job = jobs.start("prove_fix", input.repoPath, `prove ${page} @ ${input.ref}`, args, void 0, prepare, copy);
    return text(JSON.stringify({ jobId: job.id, state: job.state, before: before?.label ?? "the open commit", poll: "job_status" }));
  }), server.tool("job_status", "Progress of a sustain / diagnose / prove_fix job. Waits up to `wait` seconds for it to end, so call it again rather than sleeping. When done, includes the evidence. Without jobId, lists recent jobs.", {
    jobId: z.string().optional(),
    tail: z.number().int().min(0).max(200).optional().describe("How many last output lines to include (default: 3 while running, 12 at the end)"),
    wait: z.number().int().min(0).max(50).optional().describe("Seconds to wait for the end (default 45)")
  }, async ({ jobId, tail, wait }) => {
    if (!jobId)
      return text(JSON.stringify(jobs.list().map((j) => jobView(j, 0))));
    let job = jobs.get(jobId);
    if (!job)
      return text(`No job ${jobId} in this server session.`, !0);
    let until = Date.now() + (wait ?? 45) * 1e3;
    for (; job.state === "running" && Date.now() < until; )
      await new Promise((r) => setTimeout(r, 250));
    let running = job.state === "running", view = jobView(job, tail ?? (running ? 3 : 12));
    if (job.state !== "running" && job.evidence.length) {
      let { entries } = await readEvidence(job.repoPath), mine = entries.filter((e) => job.evidence.includes(e.file)).map((e) => e.packet);
      view.packets = mine.map(shortPacket);
      let warnings = mine.flatMap((p) => packetWarnings(p).map((w) => `${p.endpoint.method} ${p.endpoint.path}: ${w}`));
      warnings.length && (view.warnings = warnings);
    }
    return text(JSON.stringify(view));
  }), server.tool("read_evidence", 'Latest evidence packets (diagnoses and proofs) in <repoPath>/.perf/evidence, newest first, optionally for one endpoint pattern like "GET /cart/*".', {
    repoPath: z.string(),
    endpoint: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional()
  }, async ({ repoPath, endpoint, limit }) => {
    let { entries, skipped } = await readEvidence(repoPath, endpoint);
    return text(JSON.stringify({
      count: entries.length,
      packets: entries.slice(0, limit ?? 10).map((e) => ({ file: e.file, createdAt: e.packet.createdAt, ...shortPacket(e.packet) })),
      ...skipped.length > 0 ? { skipped } : {}
    }));
  }), jobs;
}
async function diagnoseApproval(repoPath) {
  let r = await checkApproval(repoPath, ["*"]);
  return r && r.includes("is not in the approved endpoints") ? `diagnose load-tests every page in the config, so the approval must include "*". ${askToApprove(repoPath, ["*"])}` : r;
}
export {
  graphFile,
  jobView,
  registerPerfTools,
  shortPacket,
  uncommitted
};
