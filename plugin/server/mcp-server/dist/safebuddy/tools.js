// packages/mcp-server/dist/safebuddy/tools.js
import path from "node:path";
import { z } from "../../../vendor/zod.js";
import { isSafeRef } from "../devbuddy.js";
import { uncommitted } from "../perfTools.js";
import { copyAt } from "../proofBase.js";
import { checkSecurityApproval } from "./approval.js";
import { runCheck, runCodeCheck } from "./check.js";
import { keysBeforeCommit } from "./code/keys.js";
import { mayAskPublicList, readSafeConfig } from "./config.js";
import { MAX_TRIES, readHistory, withReport, withTry, writeHistory } from "./history.js";
import { fixPacket, needsPages } from "./packet.js";
import { proveFix } from "./prove.js";
import { latestCheck, proofText, reportText, saveReport } from "./report.js";
import { checkAddress, siteText } from "./site/address.js";
import { findPages } from "./surface.js";
import { TestApp } from "./testApp.js";
var text = (t, isError = !1) => ({ content: [{ type: "text", text: t }], ...isError ? { isError } : {} }), failed = (e) => text(e.message, !0), WAIT_MS = 45e3;
function ready(repoPath) {
  let cfg = readSafeConfig(repoPath), refusal = checkSecurityApproval(repoPath, cfg);
  if (refusal)
    throw new Error(refusal);
  return cfg;
}
var notTested = (repoPath) => uncommitted(repoPath) ? ["The folder has changes that are not committed; they were only searched for keys."] : [];
async function checkAndSave(o) {
  let report = o.part === "code" ? await runCodeCheck({ ...o, askPublicList: mayAskPublicList(o.repoPath) }) : await runCheck({ ...o, cfg: ready(o.repoPath) });
  o.ref || report.findings.push(...await keysBeforeCommit(o.repoPath)), report.notes.push(...notTested(o.repoPath));
  let file = saveReport(o.repoPath, report), history = o.ref ? readHistory(o.repoPath) : withReport(readHistory(o.repoPath), report);
  return o.ref || writeHistory(o.repoPath, history), { report, file, text: reportText(report, history) };
}
var repoPathArg = z.string().describe("Absolute path to the project (where safebuddy.yml is)");
function registerSecurityTools(server, jobs, compiler) {
  let results = /* @__PURE__ */ new Map(), busy = () => jobs.list().find((j) => j.state === "running"), started = (job) => text(`Started ${job.id}. Read the result with security_status.`);
  server.tool("security_check", `SafeBuddy: attack the project's own app and report proven security holes. Starts a temporary copy of the committed code on this computer, cut off from the network, with the test users and test database of safebuddy.yml; the user's folder and database are never touched. Code decides every result, not the AI: HOLE PROVEN, POSSIBLE, SAFE, NOT CHECKED or DOESN'T APPLY. It checks who may open, change and delete what (login, owner, admin, own role), keys in the code and Git history, old libraries, headers, cookies, what other websites may read, files that are given out, passwords, keys and card data in answers, error messages that show the inside of the app, and secrets in the log, and lists what it does not cover. Needs a person's approval, which you cannot give; part "code" (keys and libraries) starts nothing and needs none, and no safebuddy.yml. Library names and versions go to osv.dev unless safebuddy.yml says libraries: false. Background job: read it with security_status.`, {
    repoPath: repoPathArg,
    ref: z.string().optional().describe("Check this branch or commit instead of the open one, such as a branch with all fixes"),
    part: z.enum(["all", "code"]).optional().describe("code: only keys and libraries, for any language, without starting the app")
  }, async ({ repoPath, ref, part }) => {
    try {
      if (ref !== void 0 && !isSafeRef(ref))
        return text(`"${ref}" is not a branch or commit name.`, !0);
      part !== "code" && ready(repoPath);
      let other = part === "code" ? void 0 : busy();
      if (other)
        return text(`${other.id} is still running, and both would use the same port. Wait for it.`, !0);
      let job = jobs.run("security_check", repoPath, `security check${ref ? ` of ${ref}` : ""}`, async (say) => {
        let done = await checkAndSave({ repoPath, compiler, say, ref, part });
        return results.set(job.id, done.text), [done.file];
      });
      return started(job);
    } catch (e) {
      return failed(e);
    }
  }), server.tool("security_status", "SafeBuddy: the result of a security job, or its progress; waits up to 45 seconds. Without a jobId: the last full check of the project.", { repoPath: repoPathArg, jobId: z.string().optional() }, async ({ repoPath, jobId }) => {
    if (!jobId) {
      let last = latestCheck(repoPath);
      return text(last ? reportText(last, readHistory(repoPath)) : "This project has no security check yet. Start one with security_check.");
    }
    let job = jobs.get(jobId);
    if (!job)
      return text(`No job ${jobId} in this chat.`, !0);
    for (let until = Date.now() + WAIT_MS; job.state === "running" && Date.now() < until; )
      await new Promise((r) => setTimeout(r, 300));
    return job.state === "running" ? text(`Still running. ${job.lines.slice(-3).join(`
`)}`) : job.state === "failed" ? text(`No result: ${job.note}`, !0) : text(`${results.get(jobId) ?? ""}

Saved in ${job.evidence.join(", ")}`);
  }), server.tool("security_fix_packet", "SafeBuddy: everything needed to fix one cause that security_check proved: the rule, the exact request and answer, the code, a page of the same project that does it right, and what must stay true. Fix it on a new branch safebuddy/<name>, commit, then call prove_security_fix.", { repoPath: repoPathArg, cause: z.string().describe('A cause from the check, like "owner-only:routes/orders.js"') }, async ({ repoPath, cause }) => {
    let report = latestCheck(repoPath, cause);
    if (!report)
      return text("No security check of this project looked for that yet. Start one with security_check.", !0);
    let copy;
    try {
      if (copy = copyAt(repoPath, report.commit), !needsPages(cause))
        return text(await fixPacket({ repoDir: copy.cwd, report, cause, pages: [], compiler }));
      let cfg = readSafeConfig(repoPath), dir = path.join(copy.cwd, path.relative(repoPath, cfg.app.appDir)), { pages, codeRoot } = await findPages(compiler, cfg, dir, copy.cwd, TestApp.readOnly(cfg, dir).env());
      return text(await fixPacket({ repoDir: codeRoot, report, cause, pages, compiler }));
    } catch (e) {
      return failed(e);
    } finally {
      copy?.remove();
    }
  }), server.tool("security_check_site", "SafeBuddy: a light look at a website when there is only its address: encryption, headers, cookies, what other websites may read, keys in public files, and old libraries it shows. A few normal page visits, never an attack; there is no way to attack a website. With the code of the app, use security_check instead.", { address: z.string().describe("The website the user named, like https://example.com") }, async ({ address }) => {
    try {
      return text(siteText(await checkAddress(address)));
    } catch (e) {
      return text(`${address} could not be checked: ${e.message}`, !0);
    }
  }), server.tool("prove_security_fix", "SafeBuddy: prove a security fix. Runs the same attack, plus variations you were not shown, on the version before and after the fix, runs the project's tests and compares what normal users get. Code decides: CLOSED, STILL OPEN, BROKE SOMETHING or NOT PROVEN. Only CLOSED means fixed. Needs the fix committed on a branch, and a person's approval. Background job: read it with security_status.", {
    repoPath: repoPathArg,
    cause: z.string().describe("The cause that was fixed, as in the fix packet"),
    ref: z.string().describe("Branch or commit with the fix, like safebuddy/order-owner"),
    base: z.string().optional().describe("Version to compare with; only needed when the default is not the one you want")
  }, async ({ repoPath, cause, ref, base }) => {
    try {
      if (!isSafeRef(ref))
        return text(`"${ref}" is not a branch or commit name.`, !0);
      let cfg = ready(repoPath), found = latestCheck(repoPath, cause);
      if (!found)
        return text("No security check of this project looked for that yet. Start one with security_check.", !0);
      let other = busy();
      if (other)
        return text(`${other.id} is still running, and both would use the same port. Wait for it.`, !0);
      let job = jobs.run("prove_security_fix", repoPath, `prove ${ref}`, async (say) => {
        let report = await proveFix({ repoPath, cfg, compiler, say, found, cause, ref, base }), history = withTry(readHistory(repoPath), cause, report.proof.verdict);
        return writeHistory(repoPath, history), results.set(job.id, proofText(report, history.tries[cause].length, MAX_TRIES)), [saveReport(repoPath, report)];
      });
      return started(job);
    } catch (e) {
      return failed(e);
    }
  });
}
export {
  checkAndSave,
  registerSecurityTools
};
