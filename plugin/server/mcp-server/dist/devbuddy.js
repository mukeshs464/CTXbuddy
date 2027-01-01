// packages/mcp-server/dist/devbuddy.js
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { packetsFromRateReport, parseEvidencePacket } from "../../contract/dist/index.js";
import { raisePriority, realJava } from "./quiet.js";
import { installedJar, notInstalled } from "./devbuddyInstall.js";
import { IS_PLUGIN } from "./rules.js";
import { realJava as realJava2 } from "./quiet.js";
var PERF_DIR = ".perf", EVIDENCE_DIR = path.join(PERF_DIR, "evidence"), APPROVAL_FILE = path.join(PERF_DIR, "approval.json"), MAX_LINES = 400, CLI_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "cli.js"), cliCommand = (args) => `node "${CLI_PATH}" ${args}`, noJar = () => notInstalled(cliCommand("").trimEnd());
function locateJar(env = process.env, extraCandidates = []) {
  let here = path.dirname(fileURLToPath(import.meta.url)), candidates = [
    env.DEVBUDDY_JAR,
    ...extraCandidates,
    // The plugin is tested with exactly this one; a checkout nearby may be older.
    IS_PLUGIN ? installedJar() : null,
    // packages/mcp-server/dist -> repo root -> ../devbuddy
    path.resolve(here, "../../../../devbuddy/agent/target/devbuddy-agent.jar"),
    path.resolve(process.cwd(), "../devbuddy/agent/target/devbuddy-agent.jar"),
    // CTXbuddy as a folder inside the DevBuddy repo
    path.resolve(here, "../../../../agent/target/devbuddy-agent.jar"),
    installedJar()
  ].filter((c) => !!c && c.trim() !== "");
  for (let c of candidates)
    try {
      if (fs.statSync(c).isFile())
        return c;
    } catch {
    }
  return null;
}
function locateRunnerJar(agentJar, env = process.env) {
  let jar = env.DEVBUDDY_RUNNER_JAR || path.resolve(path.dirname(agentJar), "../../runner/target/devbuddy-runner.jar");
  return fs.existsSync(jar) ? jar : agentJar;
}
function scanArgs(runnerJar, repoPath, page, graph) {
  return ["-cp", runnerJar, "com.proofix.runner.Main", "scan", repoPath, "--graph", graph, "--page", normalizePage(page)];
}
function ensurePerfDir(repoPath, sub) {
  let root = path.join(repoPath, PERF_DIR);
  fs.mkdirSync(sub ? path.join(root, sub) : root, { recursive: !0 });
  let gi = path.join(root, ".gitignore");
  return fs.existsSync(gi) || fs.writeFileSync(gi, `# CTX//COMPILE + DevBuddy run data; never committed
*
`, "utf-8"), sub ? path.join(root, sub) : root;
}
function normalizePage(page) {
  let t = page.trim().replace(/\s+/g, " "), sp = t.indexOf(" ");
  return sp < 0 ? `GET ${t}` : `${t.slice(0, sp).toUpperCase()} ${t.slice(sp + 1)}`;
}
function globToRegex(glob) {
  let esc = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${esc}$`);
}
function pageMatches(pattern, page) {
  let p = pattern.trim();
  return p === "*" ? !0 : globToRegex(normalizePage(p)).test(normalizePage(page));
}
async function readApproval(repoPath) {
  try {
    let raw = JSON.parse(await fsp.readFile(path.join(repoPath, APPROVAL_FILE), "utf-8"));
    return !Array.isArray(raw?.endpoints) || typeof raw?.expiresAt != "string" ? null : { endpoints: raw.endpoints.map(String), expiresAt: raw.expiresAt, createdAt: raw.createdAt };
  } catch {
    return null;
  }
}
async function writeApproval(repoPath, endpoints, hours, now = /* @__PURE__ */ new Date()) {
  if (endpoints.length === 0)
    throw new Error('name at least one endpoint, like "GET /cart/*" or "*"');
  if (!(hours > 0 && hours <= 72))
    throw new Error("hours must be more than 0 and at most 72");
  let a = {
    endpoints,
    expiresAt: new Date(now.getTime() + hours * 36e5).toISOString(),
    createdAt: now.toISOString()
  };
  return ensurePerfDir(repoPath), await fsp.writeFile(path.join(repoPath, APPROVAL_FILE), JSON.stringify(a, null, 2) + `
`, "utf-8"), a;
}
function askToApprove(repoPath, endpoints) {
  let args = (endpoints.some((e) => e.trim() === "*") ? ["*"] : [...new Set(endpoints)]).map((e) => `--endpoint "${e}"`).join(" ");
  return `Load runs need a person's go-ahead: ask them to run \`${cliCommand(`approve --repo "${path.resolve(repoPath)}" ${args} --hours 8`)}\`.`;
}
async function checkApproval(repoPath, pages, now = /* @__PURE__ */ new Date()) {
  let a = await readApproval(repoPath);
  if (!a)
    return `No approval found at ${APPROVAL_FILE}. ${askToApprove(repoPath, pages.length ? pages : ["*"])}`;
  if (Date.parse(a.expiresAt) <= now.getTime())
    return `The approval in ${APPROVAL_FILE} expired at ${a.expiresAt}. ${askToApprove(repoPath, [...a.endpoints, ...pages.filter((p) => !a.endpoints.some((e) => pageMatches(e, p)))])}`;
  for (let p of pages)
    if (!a.endpoints.some((e) => pageMatches(e, p)))
      return `"${normalizePage(p)}" is not in the approved endpoints (${a.endpoints.join(", ")}). ${askToApprove(repoPath, [...a.endpoints, ...pages])}`;
  return null;
}
var REF = /^[A-Za-z0-9._\/-]{1,200}$/, isSafeRef = (ref) => REF.test(ref) && !ref.startsWith("-");
function diagnoseArgs(jar, input, reportDir) {
  let cfg = path.resolve(input.repoPath, input.configPath);
  return ["-jar", jar, "test", "--config", cfg, "--report-dir", reportDir];
}
function sustainArgs(jar, input) {
  let args = [
    "-jar",
    jar,
    "sustain",
    "--config",
    path.resolve(input.repoPath, input.configPath),
    "--page",
    normalizePage(input.page),
    "--users",
    String(input.users)
  ];
  return input.targetP95Ms !== void 0 && args.push("--target-p95-ms", String(Math.round(input.targetP95Ms))), args;
}
function proveArgs(jar, input) {
  if (!isSafeRef(input.ref))
    throw new Error("ref must be a branch or commit name, like fix/batch-query");
  let args = [
    "-jar",
    jar,
    "chat",
    "--prove",
    input.ref,
    "--page",
    normalizePage(input.page),
    "--graph",
    path.resolve(input.repoPath, input.graph),
    "--base-url",
    input.baseUrl,
    "--app-start",
    input.appStart
  ];
  return input.appReadyPath && args.push("--app-ready-path", input.appReadyPath), input.appReadyLog && args.push("--app-ready-log", input.appReadyLog), input.appReadyTimeoutS && args.push("--app-ready-timeout-s", String(input.appReadyTimeoutS)), input.testCmd && args.push("--test-cmd", input.testCmd), input.targetP95Ms !== void 0 && args.push("--target-p95-ms", String(Math.round(input.targetP95Ms))), input.bodyFile && args.push("--body-file", path.resolve(input.repoPath, input.bodyFile)), args;
}
var defaultSpawn = (cmd, args, opts) => {
  let child = spawn(realJava(cmd), args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: !0 });
  return raisePriority(child.pid), child;
};
function addNote(job, note) {
  job.note = job.note ? `${job.note}; ${note}` : note;
}
var JobManager = class {
  spawnFn;
  javaCmd;
  now;
  beforeLoad;
  jobs = /* @__PURE__ */ new Map();
  constructor(spawnFn = defaultSpawn, javaCmd = process.env.DEVBUDDY_JAVA || "java", now = () => /* @__PURE__ */ new Date(), beforeLoad = async () => null) {
    this.spawnFn = spawnFn, this.javaCmd = javaCmd, this.now = now, this.beforeLoad = beforeLoad;
  }
  get(id) {
    return this.jobs.get(id);
  }
  list() {
    return [...this.jobs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }
  newId(kind) {
    let t = this.now().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "");
    return `${kind}-${t}-${randomBytes(2).toString("hex")}`;
  }
  /** Runs our own work as a job and returns at once. `work` says each line of progress and returns the files it wrote. */
  run(kind, repoPath, label, work) {
    let job = { id: this.newId(kind), kind, repoPath, label, state: "running", startedAt: this.now().toISOString(), lines: [], evidence: [] };
    return this.jobs.set(job.id, job), work((line) => {
      job.lines.push(line), job.lines.length > MAX_LINES && job.lines.shift();
    }).then((files) => {
      job.evidence.push(...files), job.state = "done";
    }).catch((e) => {
      addNote(job, e.message), job.state = "failed";
    }).finally(() => {
      job.endedAt = this.now().toISOString();
    }), job;
  }
  /** Starts DevBuddy and returns at once; `after` runs when the process ends (before the job is marked done). */
  start(kind, repoPath, label, args, after, prepare, copy) {
    let evidenceDir = ensurePerfDir(repoPath, "evidence"), job = {
      id: this.newId(kind),
      kind,
      repoPath,
      label,
      state: "running",
      startedAt: this.now().toISOString(),
      lines: [],
      evidence: []
    };
    this.jobs.set(job.id, job);
    let before = new Set(safeList(evidenceDir)), env = { ...devbuddyEnv(process.env), DEVBUDDY_EVIDENCE_DIR: evidenceDir }, push = (chunk) => {
      for (let l of String(chunk).split(/\r?\n/))
        l.trim() !== "" && (job.lines.push(l), job.lines.length > MAX_LINES && job.lines.splice(0, job.lines.length - MAX_LINES));
    }, run = (command, closed) => {
      let child;
      try {
        child = this.spawnFn(this.javaCmd, command, { cwd: copy?.cwd ?? repoPath, env });
      } catch (e) {
        copy?.remove(), job.state = "failed", job.note = `could not start java: ${e.message}`, job.endedAt = this.now().toISOString();
        return;
      }
      child.stdout?.on("data", push), child.stderr?.on("data", push), child.on("error", (e) => {
        job.note = `could not start java: ${e.message}`;
      }), child.on("close", closed);
    }, finish = async (code) => {
      job.exitCode = code;
      try {
        after && await after(job);
      } catch (e) {
        addNote(job, `after-run step failed: ${e.message}`);
      }
      for (let f of safeList(evidenceDir))
        if (!before.has(f)) {
          let rel = path.join(EVIDENCE_DIR, f);
          job.evidence.includes(rel) || job.evidence.push(rel);
        }
      copy?.remove(), job.state = job.note?.startsWith("could not start") ? "failed" : finishedState(kind, code), job.endedAt = this.now().toISOString();
    }, load = async () => {
      let warning = await this.beforeLoad(push).catch(() => null);
      warning && addNote(job, warning), run(args, finish);
    };
    return prepare ? run(prepare, (code) => {
      if (code === 0)
        return void load();
      copy?.remove(), job.note ??= "DevBuddy could not make the code map; see lastLines", job.exitCode = code, job.state = "failed", job.endedAt = this.now().toISOString();
    }) : load(), job;
  }
};
function devbuddyEnv(env) {
  let out = {};
  for (let [k, v] of Object.entries(env))
    /^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/i.test(k) || (out[k] = v);
  return out;
}
function finishedState(kind, code) {
  return code === 0 || kind === "prove_fix" && code === 7 ? "done" : "failed";
}
function safeList(dir) {
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
}
async function writeDiagnosisPackets(repoPath, reportDir, runId, now = /* @__PURE__ */ new Date()) {
  let raw = await fsp.readFile(path.join(reportDir, "report.json"), "utf-8"), packets = packetsFromRateReport(JSON.parse(raw), { runId, createdAt: now.toISOString() }), dir = ensurePerfDir(repoPath, "evidence"), out = [];
  for (let p of packets) {
    let name = `${runId}-${slug(`${p.endpoint.method} ${p.endpoint.path}`)}.json`;
    await fsp.writeFile(path.join(dir, name), JSON.stringify(p, null, 2) + `
`, "utf-8"), out.push(path.join(EVIDENCE_DIR, name));
  }
  return out;
}
function slug(s) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "endpoint";
}
async function readEvidence(repoPath, endpoint) {
  let dir = path.join(repoPath, EVIDENCE_DIR), entries = [], skipped = [];
  for (let f of safeList(dir)) {
    let rel = path.join(EVIDENCE_DIR, f), text;
    try {
      text = await fsp.readFile(path.join(dir, f), "utf-8");
    } catch (e) {
      skipped.push({ file: rel, error: e.message });
      continue;
    }
    let r = parseEvidencePacket(text);
    if (!r.ok) {
      skipped.push({ file: rel, error: r.error });
      continue;
    }
    endpoint && !pageMatches(endpoint, `${r.packet.endpoint.method} ${r.packet.endpoint.path}`) || entries.push({ file: rel, packet: r.packet });
  }
  return entries.sort((a, b) => b.packet.createdAt.localeCompare(a.packet.createdAt)), { entries, skipped };
}
function packetWarnings(p) {
  let out = [], req = 0, err = 0;
  for (let l of p.levels ?? [])
    req += l.requests ?? 0, err += l.errors ?? 0;
  if (req > 0 && err / req > 0.5) {
    let cls = Object.entries((p.levels ?? []).reduce((acc, l) => {
      for (let [k, v] of Object.entries(l.errorsByClass ?? {}))
        acc[k] = (acc[k] ?? 0) + v;
      return acc;
    }, {})).map(([k, v]) => `${v} ${k}`).join(", ");
    out.push(`${Math.round(err / req * 100)}% of requests failed${cls ? ` (${cls})` : ""}; the latency numbers measure errors, not the page. Check the request body (prove_fix \`body\`), auth and sample ids, then run again.`);
  }
  return out;
}
export {
  APPROVAL_FILE,
  CLI_PATH,
  EVIDENCE_DIR,
  JobManager,
  PERF_DIR,
  addNote,
  askToApprove,
  checkApproval,
  cliCommand,
  devbuddyEnv,
  diagnoseArgs,
  ensurePerfDir,
  finishedState,
  isSafeRef,
  locateJar,
  locateRunnerJar,
  noJar,
  normalizePage,
  packetWarnings,
  pageMatches,
  proveArgs,
  readApproval,
  readEvidence,
  realJava2 as realJava,
  scanArgs,
  slug,
  sustainArgs,
  writeApproval,
  writeDiagnosisPackets
};
