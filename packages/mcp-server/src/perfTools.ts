import fs from "node:fs";
import path from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  checkApproval,
  diagnoseArgs,
  ensurePerfDir,
  JobManager,
  locateJar,
  normalizePage,
  packetWarnings,
  proveArgs,
  readEvidence,
  withTargetUsers,
  writeDiagnosisPackets,
  type Job,
} from "./devbuddy.js";

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError = false): Text => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });

const NO_JAR =
  "DevBuddy is not built. Set DEVBUDDY_JAR to devbuddy-agent.jar, or build it next to this repo: " +
  "`runner/mvnw -f runner/pom.xml install && agent/mvnw -f agent/pom.xml package` in ../devbuddy.";

export function jobView(job: Job, tail = 40) {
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
    evidence: job.evidence,
  };
}

/** diagnose, prove_fix, job_status, read_evidence. Long runs are background jobs so editors don't time out. */
export function registerPerfTools(server: McpServer, jobs = new JobManager(), jarFinder = () => locateJar()): JobManager {
  server.tool(
    "diagnose",
    "Run DevBuddy's deterministic load test (no AI) on the app described by devbuddy.yml, on this machine only. Set `users` to choose how many simulated users it steps up to. Starts a background job and returns its jobId; poll job_status. Writes one evidence packet per endpoint to .perf/evidence. Needs an approval in .perf/approval.json.",
    {
      repoPath: z.string().describe("Absolute path to the app's repository (where .perf/ lives)"),
      configPath: z.string().default("devbuddy.yml").describe("DevBuddy config, relative to repoPath"),
      users: z
        .number()
        .int()
        .min(1)
        .max(10000)
        .optional()
        .describe("Step up to this many simulated users (load.targetUsers); default: the config's value"),
    },
    async ({ repoPath, configPath, users }) => {
      const jar = jarFinder();
      if (!jar) return text(NO_JAR, true);
      const refusal = await diagnoseApproval(repoPath);
      if (refusal) return text(refusal, true);
      const runId = `diag-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}`;
      const reportDir = ensurePerfDir(repoPath, path.join("reports", runId));
      let cfg = configPath;
      if (users !== undefined) {
        try {
          const yaml = fs.readFileSync(path.resolve(repoPath, configPath), "utf-8");
          cfg = path.join(ensurePerfDir(repoPath, "configs"), `${runId}.yml`);
          fs.writeFileSync(cfg, withTargetUsers(yaml, users), "utf-8");
        } catch (e) {
          return text(`users: ${(e as Error).message}`, true);
        }
      }
      const label = `diagnose ${configPath}${users !== undefined ? ` up to ${users} users` : ""}`;
      const job = jobs.start("diagnose", repoPath, label, diagnoseArgs(jar, { repoPath, configPath: cfg }, reportDir), async (j) => {
        if (j.exitCode === 0) j.evidence.push(...(await writeDiagnosisPackets(repoPath, reportDir, runId)));
      });
      return text(JSON.stringify({ jobId: job.id, state: job.state, poll: "job_status" }, null, 2));
    }
  );

  server.tool(
    "prove_fix",
    "Prove a fix with DevBuddy (steps through 10, 25, 50 and 100 users; DevBuddy's --prove has no option to change that yet): builds the before and after (git ref) in separate worktrees, runs the tests and the same step-up load on both, compares responses (values, row counts, order) and returns a code-computed verdict: PROVEN, IMPROVED, NO REAL CHANGE, WORSE or BROKE SOMETHING. Background job; poll job_status. Needs an approval covering the endpoint.",
    {
      repoPath: z.string().describe("Absolute path to the app's repository"),
      endpoint: z.string().describe('The page to prove, like "POST /checkout"'),
      ref: z.string().describe("Branch or commit with the fix, like fix/batch-query"),
      graph: z.string().describe("DevBuddy code graph (.rl), relative to repoPath"),
      baseUrl: z.string().describe("Where the app answers, like http://localhost:8080"),
      appStart: z.string().describe("Command that starts the app (DevBuddy runs it in each worktree)"),
      appReadyPath: z.string().optional().describe("Health path to wait for, like /actuator/health"),
      appReadyLog: z
        .string()
        .optional()
        .describe("Text in the app's log that means it is really ready (use it when the app answers before its data is loaded)"),
      testCmd: z.string().optional().describe("Test command run before and after, like ./mvnw -q test"),
      targetP95Ms: z.number().positive().optional().describe("p95 goal in ms"),
      body: z.string().optional().describe('JSON request body for POST/PUT pages, like {"cartId":1}'),
    },
    async (input) => {
      const jar = jarFinder();
      if (!jar) return text(NO_JAR, true);
      if (!/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(input.baseUrl)) {
        return text("baseUrl must be on this machine (localhost / 127.0.0.1); DevBuddy only sends load to loopback.", true);
      }
      const refusal = await checkApproval(input.repoPath, [input.endpoint]);
      if (refusal) return text(refusal, true);
      let bodyFile: string | undefined;
      if (input.body !== undefined) {
        try {
          JSON.parse(input.body);
        } catch {
          return text("body must be valid JSON", true);
        }
        bodyFile = path.join(ensurePerfDir(input.repoPath, "bodies"), `${Date.now()}.json`);
        fs.writeFileSync(bodyFile, input.body, "utf-8");
      }
      let args: string[];
      try {
        args = proveArgs(jar, { ...input, page: input.endpoint, bodyFile });
      } catch (e) {
        return text((e as Error).message, true);
      }
      const job = jobs.start("prove_fix", input.repoPath, `prove ${normalizePage(input.endpoint)} @ ${input.ref}`, args);
      return text(JSON.stringify({ jobId: job.id, state: job.state, poll: "job_status" }, null, 2));
    }
  );

  server.tool(
    "job_status",
    "Progress of a diagnose / prove_fix job. When done, includes the evidence packets it wrote. Without jobId, lists recent jobs.",
    {
      jobId: z.string().optional(),
      tail: z.number().int().min(0).max(200).optional().describe("How many last output lines to include (default 40)"),
    },
    async ({ jobId, tail }) => {
      if (!jobId) return text(JSON.stringify(jobs.list().map((j) => jobView(j, 0)), null, 2));
      const job = jobs.get(jobId);
      if (!job) return text(`No job ${jobId} in this server session.`, true);
      const view: Record<string, unknown> = jobView(job, tail ?? 40);
      if (job.state !== "running" && job.evidence.length) {
        const { entries } = await readEvidence(job.repoPath);
        const mine = entries.filter((e) => job.evidence.includes(e.file)).map((e) => e.packet);
        view.packets = mine;
        const warnings = mine.flatMap((p) => packetWarnings(p).map((w) => `${p.endpoint.method} ${p.endpoint.path}: ${w}`));
        if (warnings.length) view.warnings = warnings;
      }
      return text(JSON.stringify(view, null, 2));
    }
  );

  server.tool(
    "read_evidence",
    "Latest evidence packets (diagnoses and proofs) in <repoPath>/.perf/evidence, newest first, optionally for one endpoint pattern like \"GET /cart/*\".",
    {
      repoPath: z.string(),
      endpoint: z.string().optional(),
      limit: z.number().int().min(1).max(50).optional(),
    },
    async ({ repoPath, endpoint, limit }) => {
      const { entries, skipped } = await readEvidence(repoPath, endpoint);
      return text(
        JSON.stringify(
          { count: entries.length, packets: entries.slice(0, limit ?? 10), skipped },
          null,
          2
        )
      );
    }
  );

  return jobs;
}

/** A diagnosis tests every page in the config, so the approval must cover all of them ("*"). */
async function diagnoseApproval(repoPath: string): Promise<string | null> {
  const r = await checkApproval(repoPath, ["*"]);
  if (r && r.includes("is not in the approved endpoints")) {
    return 'diagnose load-tests every page in the config, so the approval must include "*".';
  }
  return r;
}
