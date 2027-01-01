// packages/mcp-server/dist/checkApp.js
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "../../vendor/yaml.js";
import { z } from "../../vendor/zod.js";
import { passQuestions } from "./askPerson.js";
import { BEGIN, FORMAT, LIMITS, SAY_FIRST } from "./checkAppText.js";
import { devbuddyEnv, locateJar, noJar } from "./devbuddy.js";
import { openLink, PersonPage } from "./personPage.js";
import { raisePriority, realJava } from "./quiet.js";
import { storeDir } from "./store.js";
var MAX_STORIES = 5, RUNS = 60, UNKNOWN_SECONDS = 300, spawnJava = (args, cwd) => {
  let child = spawn(realJava(process.env.DEVBUDDY_JAVA || "java"), args, {
    cwd,
    env: devbuddyEnv(process.env),
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: !0
  });
  return raisePriority(child.pid), child;
}, ONLY_SAVED = /^(?: {4}Not watched, a lost change here would not be seen: |Changes every time, so not compared: |Ignored by the rules file: )/, fields = (job) => job.lines.find((l) => l.startsWith("Fields: "))?.slice(8), testName = (s) => `${s.first} + ${s.second} (${s.customers === 1 ? "same customer" : "two customers"})`, ended = (j) => j.state !== "asking" && j.state !== "running";
function checksum(files, start) {
  let parts = [start, files.actions, files.rules, files.postgres].map((p) => p === void 0 ? "-" : `${p.replace(/\r\n/g, `
`).length}:${p.replace(/\r\n/g, `
`)}`);
  return createHash("sha256").update(`check 1
${RUNS}
${parts.join(`
`)}
`, "utf-8").digest("hex");
}
var minutes = (seconds) => {
  let m = Math.max(1, Math.ceil(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
};
function reason(s) {
  switch (s.end) {
    case "no":
      return "Not run: you said no.";
    case "closed":
      return "Not run: the page was closed without an answer.";
    case "no answer":
      return "Not run: there was no answer in 10 minutes.";
    case "nothing chosen":
      return "Not run: no test was chosen.";
    default:
      return `Not run: DevBuddy's page didn't open in your browser (${s.why ?? "not known why"}).`;
  }
}
var COPY = "I test a copy. Your app and your data are not changed.";
function copyLines(q) {
  let a = q.about ?? {};
  return [
    `Your current code, as it is in git (${a.commit ?? "the last commit"})`,
    ...a.files?.length ? [`Files that are not in git, copied too: ${a.files.join(", ")}`] : [],
    a.postgres ? "The copy can use only a private, empty PostgreSQL server made for it: not your own, no mail, no other program or computer" : "The copy can use only its own SQLite database: no database server, no mail, no other program or computer"
  ];
}
var DONE_ONCE = "Done once in the copy: ", START = "Start command: ";
function requests(files) {
  return (parse(files.actions).actions ?? []).map((a) => `"${String(a.name)}" is the request ${String(a.request)}`);
}
function copyPage(q, files) {
  return {
    title: "May I copy your app and try these actions once?",
    lines: [...q.covers.filter((c) => c.startsWith(DONE_ONCE)).map((c) => `\u2022 ${c.slice(DONE_ONCE.length)}`), ...q.covers.filter((c) => c.startsWith(START)), COPY],
    covers: { title: "Your yes covers this and nothing else:", lines: [...requests(files), ...copyLines(q), ...q.covers.filter((c) => !c.startsWith(DONE_ONCE) && !c.startsWith(START))] },
    yes: "Yes",
    no: "No"
  };
}
function setupLines(files, copy) {
  let rules = parse(files.rules), next = parse(files.actions).next_page;
  return [
    ...(rules.rules ?? []).map((r) => `Rule: ${String(r.name).trim()}`),
    ...(rules.ignore ?? []).map((i) => `Not compared, by the rules file: ${String(i)}`),
    ...next ? [`Page opened after every try: ${String(next)}`] : [],
    ...copy.covers.filter((c) => !c.startsWith(DONE_ONCE))
  ];
}
var testLine = (s) => `Test: ${testName(s)}, up to ${RUNS} runs`, sameLines = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
function block(lines, test) {
  let at = lines.findIndex((l) => l.startsWith(`${test}: `));
  if (at < 0)
    return [];
  let to = at + 1;
  for (; to < lines.length && lines[to].startsWith("    "); )
    to++;
  return lines.slice(at, to);
}
function result(lines, test) {
  let b = block(lines, test), head = b[0]?.slice(test.length + 2) ?? "", runs = /(\d+) of \d+ runs overlapped/.exec(head)?.[1], count = (word) => Number(b.map((l) => new RegExp(`^    (\\d+): ${word}`).exec(l)?.[1]).find(Boolean) ?? 0), problem = (what, n) => ({ text: `Problem: ${what} in ${n} of ${runs} tries.`, problem: !0 });
  if (/^(?:NOT TESTED|.*NOT RELIABLE)/.test(head))
    return { text: `Not known. ${head}`, problem: !1 };
  if (/\bINCONSISTENT\b/.test(head))
    return problem("wrong data", count("inconsistent"));
  if (/\bHALF DONE\b/.test(head))
    return problem("only half of it was saved", count("refused, but left"));
  let error = /(SERVER ERROR|NO ANSWER) in (\d+) of/.exec(head);
  if (error)
    return problem(error[1] === "NO ANSWER" ? "the app did not answer" : "a server error", error[2]);
  let apart = /ANSWER THAT NEITHER ORDER GIVES in (\d+) of/.exec(head);
  if (apart)
    return problem("the two got answers that don't go together", apart[1]);
  let look = /LOOK AT THIS: .* in (\d+) of/.exec(head);
  return look ? { text: `Look at this: a page that is not normal in ${look[1]} of ${runs} tries. The data was right.`, problem: !1 } : /^clean\b/.test(head) ? { text: `No problem found in ${runs} tries.`, problem: !1 } : /^NOTHING WRONG/.test(head) ? { text: `No problem found in what was watched, in ${runs} tries.`, problem: !1 } : lines.find((l) => l.trim().startsWith(`${test}: HIDDEN`)) ? { text: "Not tested: you called this normal before.", problem: !1 } : { text: head ? `Not known. ${head}` : "Not known: there is no result.", problem: !1 };
}
var CheckJobs = class {
  spawnFn;
  open;
  times;
  jobs = /* @__PURE__ */ new Map();
  constructor(spawnFn = spawnJava, open = openLink, times = {}) {
    this.spawnFn = spawnFn, this.open = open, this.times = times;
  }
  get(id) {
    return this.jobs.get(id);
  }
  /** Finished tries of a project, in this session. */
  tries(repoPath) {
    return [...this.jobs.values()].filter((j) => j.kind === "try" && j.state === "done" && j.repoPath === repoPath).length;
  }
  busy() {
    return [...this.jobs.values()].find((j) => !ended(j));
  }
  job(kind, repoPath, files, start, stories) {
    let id = `check-${kind}-${(/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace(/\..*$/, "")}-${randomBytes(2).toString("hex")}`, job = { id, kind, repoPath, dir: path.join(storeDir(), "checks", id), files, start, state: "asking", lines: [], stories, seconds: 0 };
    return fs.mkdirSync(job.dir, { recursive: !0 }), this.jobs.set(id, job), job;
  }
  /** Every action once. The first page comes as soon as DevBuddy says what it would copy. */
  try(jar, repoPath, files, start) {
    let job = this.job("try", repoPath, files, start, []), page, from = Date.now();
    return this.java(jar, job, async (q) => {
      if (q.about?.kind !== "copy" || page || q.checksum !== checksum(job.files, job.start))
        return !1;
      page = await PersonPage.ask(copyPage(q, job.files), this.open, this.times);
      let said = await page.answer();
      return ended(job) ? !1 : said.yes ? (from = Date.now(), job.state = "running", job.copy = q, page.show({ title: "Thank you. I try the actions in the copy.", lines: ["Another page opens when Claude has the tests ready. You can close this one."] }), !0) : (job.notRun = reason(said), !1);
    }).then(() => {
      job.seconds = (Date.now() - from) / 1e3, job.state === "done" ? page?.show({ title: "The actions were tried", lines: ["Claude now writes the tests. Another page opens with them. You can close this one."] }) : job.state === "stopped" && page?.show({ title: "DevBuddy stopped", lines: ["The actions could not be tried. Claude tells you why. You can close this page."] });
    }), job;
  }
  /** The tests: first the page, and only after the yes anything else. */
  run(jar, tried, stories) {
    let job = this.job("run", tried.repoPath, tried.files, tried.start, stories.map((story) => ({ story, chosen: !1 })));
    return this.tests(jar, job, tried).catch(() => {
      ended(job) || (job.state = "stopped"), job.lines.push("DevBuddy stopped because of a problem of its own.");
    }), job;
  }
  async tests(jar, job, tried) {
    let stories = job.stories.map((s) => s.story), times = new Map(tried.lines.flatMap((l) => {
      let m = /^Takes at most about (\d+) s: (.+)$/.exec(l);
      return m ? [[m[2], Number(m[1])]] : [];
    })), testing = stories.reduce((sum, s) => sum + 2 * (times.get(testName(s)) ?? UNKNOWN_SECONDS), 0), setup = setupLines(tried.files, tried.copy), page = await PersonPage.ask({
      title: "What should I test in your app?",
      lines: [],
      choices: stories.map((s) => ({ title: s.story, detail: `Must stay true: ${s.stays_true}` })),
      after: [`This takes at most about ${minutes(testing + tried.seconds)}, less with fewer tests.`, COPY],
      covers: {
        title: `Your yes covers the tests that you ticked and a new copy for them, nothing else. Each test is tried up to ${RUNS} times.`,
        lines: [...stories.map((s, i) => `Test ${i + 1}: ${testName(s)}`), ...requests(tried.files), ...copyLines(tried.copy), ...setup, ...fields(tried) ? [fields(tried)] : []]
      },
      yes: "Run these tests",
      no: "Don't run"
    }, this.open, this.times), said = await page.answer();
    if (!said.yes) {
      job.notRun = reason(said), this.end(job, "not run");
      return;
    }
    said.chosen.forEach((i) => job.stories[i].chosen = !0);
    let chosen = said.chosen.map((i) => stories[i]);
    job.state = "running", job.files = { ...tried.files, actions: `pairs: ${JSON.stringify(chosen.map(({ first, second, customers }) => ({ first, second, customers })))}
${tried.files.actions}` }, page.show({ title: "I am testing now", lines: [`This takes at most about ${minutes(testing + tried.seconds)}. The results come here. You can also close this page: Claude gets them too.`, COPY] });
    let agreed = checksum(job.files, job.start), covers = [...chosen.map(testLine), ...setup];
    await this.java(jar, job, async (q) => {
      let changed2 = () => (job.notRun = "Not run: something changed after you saw the page, so your yes doesn't count for it. Start again with check_app_try.", !1);
      if (q.checksum !== agreed)
        return changed2();
      if (q.about?.kind === "copy") {
        let then = tried.copy;
        return JSON.stringify(q.about) === JSON.stringify(then.about) && q.question === then.question && sameLines(q.covers, then.covers.filter((c) => !c.startsWith(DONE_ONCE))) || changed2();
      }
      if (q.about?.kind !== "tests")
        return !1;
      if (!sameLines(q.covers, covers))
        return changed2();
      let seconds = q.about.seconds ?? 1 / 0;
      if (seconds <= testing)
        return !0;
      job.state = "asking";
      let longer = await PersonPage.ask({
        title: "It takes longer than I told you. Go on?",
        lines: [`The tests you chose take at most about ${Number.isFinite(seconds) ? minutes(seconds) : "a time I don't know"}.`, COPY],
        covers: { title: "Your yes covers this and nothing else:", lines: covers },
        yes: "Yes",
        no: "No"
      }, this.open, this.times), more = await longer.answer();
      return ended(job) ? !1 : (job.state = "running", more.yes ? longer.show({ title: "Thank you", lines: ["The results come on the page before this one. You can close this one."] }) : job.notRun = reason(more), more.yes);
    }), page.onNormal = async (row) => {
      let it = job.stories[row];
      return !it || !await this.keepNormal(jar, job, testName(it.story)) ? null : (it.normal = !0, "You called this normal. It is not tested again, and every later report still names it.");
    }, page.show(this.results(job));
  }
  results(job) {
    if (job.state === "not run")
      return { title: job.notRun.split(/[:.] ?/)[0], lines: [job.notRun] };
    if (job.state === "stopped")
      return { title: "DevBuddy stopped", lines: ["There is no result. Claude tells you why."] };
    let rows = job.stories.map(({ story, chosen }) => chosen ? { title: story.story, ...result(job.lines, testName(story)) } : { title: story.story, text: "Not tested: you didn't tick it.", problem: !1 });
    return {
      title: "The results",
      lines: [],
      rows,
      foot: [...fields(job) ? [fields(job)] : [], "No problem found means that none of these tries went wrong, not that none ever can.", "The app itself was not changed."]
    };
  }
  /** Only after a click on the page. */
  keepNormal(jar, job, test) {
    return new Promise((resolve) => {
      try {
        let child = this.spawnFn(["-jar", jar, "consistency", "normal", "--repo", job.repoPath, "--actions", path.join(job.dir, "actions.yml"), "--rules", path.join(job.dir, "rules.yml"), "--test", test], job.repoPath);
        child.on("error", () => resolve(!1)), child.on("close", (code) => resolve(code === 0));
      } catch {
        resolve(!1);
      }
    });
  }
  /** Writes the files outside the project and starts DevBuddy, which asks before it does anything. */
  java(jar, job, ask) {
    let args = ["-jar", jar, "consistency", job.kind === "try" ? "try" : "check", "--ask-lines", "--repo", job.repoPath];
    for (let [name, text2] of Object.entries(job.files))
      text2 !== void 0 && (fs.writeFileSync(path.join(job.dir, `${name}.yml`), text2, "utf-8"), args.push(`--${name}`, path.join(job.dir, `${name}.yml`)));
    job.start && args.push("--start", job.start);
    let line = (l) => {
      l.trim() && job.lines.length < 2e3 && job.lines.push(l);
    };
    return new Promise((resolve) => {
      let end = (state) => {
        ended(job) || this.end(job, job.notRun ? "not run" : state), resolve();
      };
      try {
        let child = this.spawnFn(args, job.repoPath);
        passQuestions(child, ask, line), child.stderr?.on("data", (c) => String(c).split(/\r?\n/).forEach((l) => l.startsWith("consistency: ") && line(l))), child.stdin?.on("error", () => {
        }), child.on("error", (e) => {
          line(`DevBuddy could not start java: ${e.message}`), end("stopped");
        }), child.on("close", (code) => end(code === 0 || code === 4 ? "done" : "stopped"));
      } catch (e) {
        line(`DevBuddy could not start java: ${e.message}`), end("stopped");
      }
    });
  }
  end(job, state) {
    job.state = state, state === "not run" && (job.lines = [job.notRun]), fs.writeFileSync(path.join(job.dir, "report.txt"), `${job.lines.join(`
`)}
`, "utf-8");
  }
};
async function attend(job, ms) {
  for (let until = Date.now() + ms; !ended(job) && Date.now() < until; )
    await new Promise((r) => setTimeout(r, 100));
}
function view(job) {
  let out = [`jobId: ${job.id}`, `state: ${job.state === "asking" ? "DevBuddy's page is open in the person's browser and waits for their answer" : job.state}`];
  if (job.state === "not run")
    return [...out, job.notRun, "Tell the person exactly this. Don't ask again unless they want it."].join(`
`);
  if (job.state !== "asking")
    for (let s of job.stories)
      out.push(`Story "${s.story.story}" = ${testName(s.story)}: ${s.normal ? "the person called the result normal" : s.chosen ? "chosen" : "NOT TESTED, the person didn't tick it"}`);
  return out.push(...job.state === "running" ? job.lines.slice(-4) : ended(job) ? job.lines.filter((l) => !ONLY_SAVED.test(l)) : []), ended(job) ? out.push(`Full report, with every field that was not watched: ${path.join(job.dir, "report.txt")}`, LIMITS) : out.push("Call check_app_status with this jobId until it is done. Don't answer for the person, and don't look for the page."), out.join(`
`);
}
var SETUP = /^(?:\.mcp\.json|CLAUDE\.md|devbuddy\.yml|\.claude\/.*|\.perf\/.*)$/;
function changed(repoPath) {
  let git = (...args) => spawnSync("git", ["-c", "core.quotePath=false", ...args], { cwd: repoPath, encoding: "utf-8", windowsHide: !0 }), top = git("rev-parse", "--show-toplevel");
  if (top.error)
    return "git could not be run. Is it installed?";
  if (top.status !== 0)
    return /safe\.directory/.test(top.stderr) ? `git refuses this folder, because another user of this computer owns it. If the person trusts it, they can run this themselves, don't run it for them: git config --global --add safe.directory "${repoPath.replace(/\\/g, "/")}"` : "This folder is not in a git repository, and DevBuddy makes its safe copy from git.";
  let root = top.stdout.trim(), prefix = git("rev-parse", "--show-prefix").stdout.trim(), status = git("status", "--porcelain");
  if (status.status !== 0)
    return "git could not say what has changed in this folder.";
  let files = status.stdout.split(`
`).filter(Boolean).map((l) => ({ added: l.startsWith("?? "), name: l.slice(3).replace(/^"|"$/g, "") })).filter(({ added, name }) => !(added && name.endsWith("/") && fs.existsSync(path.join(root, name, "pyvenv.cfg")))).filter(({ name }) => name.includes(" -> ") || !(SETUP.test(name) || name.startsWith(prefix) && SETUP.test(name.slice(prefix.length)))).map(({ name }) => name);
  return files.length === 0 ? null : `There are changes that are not in git (${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}). The person must commit or stash them first; don't do it yourself.`;
}
var text = (t, isError = !1) => ({ content: [{ type: "text", text: t }], ...isError ? { isError } : {} });
function registerCheckAppTools(mcp, jobs = new CheckJobs(), jarFinder = () => locateJar(), waitMs = 45e3) {
  let repoPath = z.string().describe("Absolute path to the app's repository"), running = () => text(`Another check is not finished: ${jobs.busy().id}. Call check_app_status.`, !0);
  return mcp.tool("check_app_begin", `First step of "check my app": finds wrong data that appears only when people act at the same moment, on a safe local copy. Before you call it, say to the person: "${SAY_FIRST}" Returns which apps are supported, what to tell the person before reading any code, and how to write the actions and rules. Changes nothing.`, { repoPath }, async ({ repoPath: repoPath2 }) => {
    if (!jarFinder())
      return text(noJar(), !0);
    let why = fs.existsSync(repoPath2) ? changed(path.resolve(repoPath2)) : "This folder does not exist.";
    return text([BEGIN, ...why ? [`STOP HERE: ${why}`] : [], LIMITS, FORMAT].join(`

`), why !== null);
  }), mcp.tool("check_app_try", `Second step: DevBuddy asks the person on a page in their browser, makes a safe copy, starts the app there and does every action once, alone. If you have not said it yet, first say: "${SAY_FIRST}" Returns which actions work, which tables each one reads and writes, and which pairs are worth a test, the worst harm first. Correct an action that didn't work and call it again; DevBuddy counts and allows three corrections for each. Names, status codes and counts only.`, {
    repoPath,
    actions: z.string().max(5e4).describe("The actions as YAML, as check_app_begin describes; without pairs. The person reads their names"),
    rules: z.string().max(5e4).describe("The rules as YAML"),
    postgres: z.string().max(1e4).optional().describe("For an app with PostgreSQL: env and commands as YAML"),
    start: z.string().max(500).optional().describe("The start command, when it isn't the usual one")
  }, async ({ repoPath: repoPath2, actions, rules, postgres, start }) => {
    let jar = jarFinder();
    if (!jar)
      return text(noJar(), !0);
    if (/^["']?(pairs|normal)["']?\s*:/m.test(actions))
      return text("Leave pairs and normal out of the actions: the person chooses the tests in the next step.", !0);
    let why = changed(path.resolve(repoPath2));
    if (why)
      return text(why, !0);
    if (jobs.busy())
      return running();
    let job = jobs.try(jar, path.resolve(repoPath2), { actions: actions.replace(/^---\s*\n/, ""), rules, ...postgres === void 0 ? {} : { postgres } }, start ?? "");
    return await attend(job, waitMs), text(view(job));
  }), mcp.tool("check_app_run", `Third step: shows the person up to ${MAX_STORIES} short stories on a page in their browser, and after their yes tests exactly the ticked ones in a new safe copy. Code decides what is wrong, no AI. Report its result as it is, with everything that was not tested, not watched or hidden.`, {
    tryId: z.string().describe("The jobId of the finished check_app_try"),
    stories: z.array(z.object({
      story: z.string().min(5).max(200).describe("One short plain sentence about two things that happen at the same moment, for a person who knows no code"),
      stays_true: z.string().min(5).max(200).describe('What must stay true, in the same plain words, like "one desk belongs to one person"'),
      first: z.string().describe("Name of an action"),
      second: z.string().describe("Name of an action; the same one is allowed"),
      customers: z.union([z.literal(1), z.literal(2)]).describe("1: one customer does both; 2: two customers")
    })).min(1).max(MAX_STORIES)
  }, async ({ tryId, stories }) => {
    let jar = jarFinder();
    if (!jar)
      return text(noJar(), !0);
    let tried = jobs.get(tryId);
    if (!tried || tried.kind !== "try" || tried.state !== "done" || !tried.copy)
      return text("Finish check_app_try first, in this session.", !0);
    let clean = stories.map((s) => ({ ...s, story: s.story.replace(/\s+/g, " ").trim(), stays_true: s.stays_true.replace(/\s+/g, " ").trim() }));
    if (new Set(clean.map(testName)).size < clean.length)
      return text("Two stories are the same test.", !0);
    let names = new Set((parse(tried.files.actions).actions ?? []).map((a) => String(a.name))), unknown = clean.flatMap((s) => [s.first, s.second]).find((n) => !names.has(n));
    if (unknown !== void 0)
      return text(`There is no action with the name "${unknown}".`, !0);
    if (jobs.busy())
      return running();
    if (/^[1-9]\d* important/.test(fields(tried) ?? "") && jobs.tries(tried.repoPath) < 2)
      return text(`Not yet. ${fields(tried)} Add rules for the important ones, or put those that don't matter on the ignore list of the rules, and call check_app_try again. What is still not watched after that is shown to the person.`, !0);
    let job = jobs.run(jar, tried, clean);
    return await attend(job, waitMs), text(view(job));
  }), mcp.tool("check_app_status", "Progress and result of check_app_try or check_app_run. Waits up to 45 seconds, so call it again instead of sleeping.", { jobId: z.string() }, async ({ jobId }) => {
    let job = jobs.get(jobId);
    return job ? (await attend(job, waitMs), text(view(job))) : text("No such check in this session.", !0);
  }), jobs;
}
export {
  CheckJobs,
  changed,
  checksum,
  registerCheckAppTools,
  result
};
