// packages/mcp-server/dist/safebuddy/command.js
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { ContextCompiler } from "../../../compiler/dist/index.js";
import { SECURITY_APPROVAL_FILE, writeSecurityApproval } from "./approval.js";
import { accessTable } from "./access.js";
import { readSafeConfig } from "./config.js";
import { accept } from "./history.js";
import { latestCheck } from "./report.js";
import { reportSarif } from "./sarif.js";
import { checkAddress, siteText } from "./site/address.js";
import { findPages } from "./surface.js";
import { TestApp } from "./testApp.js";
import { checkAndSave } from "./tools.js";
async function askPerson(question) {
  if (!process.stdin.isTTY)
    throw new Error("Only a person can do this: run it in your own terminal.");
  let lines = createInterface({ input: process.stdin, output: process.stdout }), answer = await lines.question(`${question} Type yes: `);
  return lines.close(), answer.trim().toLowerCase() === "yes";
}
function whatRuns(cfg) {
  let db = cfg.database;
  return [
    `Starts a temporary copy of the project with: ${cfg.app.command}`,
    ...cfg.setup ? [`Fills the test database first with: ${cfg.setup}`] : [],
    ...cfg.app.testCommand ? [`Runs the project's tests with: ${cfg.app.testCommand}`] : [],
    `Test database: ${db.kind === "file" ? `${db.file}, a new file in the copy` : db.kind === "memory" ? "none, the app keeps its data in memory" : `${new URL(db.url).pathname.slice(1)} on this computer; attacks change and delete what is in it`}`,
    ...cfg.libraries ? ["Sends names and versions of the project's public libraries to osv.dev, to look for known problems. Turn it off with `libraries: false`."] : [],
    `Attacks http://127.0.0.1:${cfg.app.port} only. The app cannot reach other computers while it runs.`
  ];
}
async function safebuddyCommand(argv) {
  let verb = ["map", "approve", "accept", "code", "site", "sarif"].includes(argv[0]) ? argv[0] : "check", rest = verb === "check" ? argv : argv.slice(1), options = {}, plain = [];
  for (let i = 0; i < rest.length; i++)
    if (["--ref", "--hours", "--because", "--out"].includes(rest[i]) && rest[i + 1])
      options[rest[i].slice(2)] = rest[++i];
    else {
      if (rest[i].startsWith("-"))
        throw new Error(`safebuddy: unexpected argument ${rest[i]}`);
      plain.push(rest[i]);
    }
  let hole = verb === "accept" ? plain.shift() : void 0;
  if (verb === "site") {
    if (!plain[0])
      throw new Error("safebuddy site <address of the website>");
    let report = await checkAddress(plain[0], { say: (l) => console.error(`[safebuddy] ${l}`) });
    return console.log(siteText(report)), report.findings.some((f) => f.result === "HOLE PROVEN") ? 1 : 0;
  }
  let repoPath = path.resolve(plain[0] ?? ".");
  if (verb === "accept") {
    if (!hole || !options.because)
      throw new Error('safebuddy accept <hole id> --because "<reason>"');
    if (!await askPerson(`Accept hole ${hole} and leave it open?`))
      return 1;
    let h = accept(repoPath, hole, options.because, latestCheck(repoPath));
    return console.log(`Accepted: ${h.page}, ${h.check}. Later reports still show it, with your reason.`), 0;
  }
  if (verb === "sarif") {
    let last = latestCheck(repoPath);
    if (!last)
      throw new Error("This project has no security check yet. Run one first.");
    let text = `${JSON.stringify(reportSarif(repoPath, last), null, 2)}
`;
    return options.out ? fs.writeFileSync(options.out, text, "utf-8") : process.stdout.write(text), 0;
  }
  let compiler = new ContextCompiler(), check = async (part) => {
    let done = await checkAndSave({ repoPath, compiler, say: (l) => console.error(`[safebuddy] ${l}`), ref: options.ref, part });
    return console.log(`${done.text}

Saved in ${done.file}`), done.report.findings.some((f) => f.result === "HOLE PROVEN") ? 1 : 0;
  };
  if (verb === "code")
    return check("code");
  let cfg = readSafeConfig(repoPath);
  if (verb === "approve") {
    let hours = Number(options.hours ?? 8);
    if (console.log([`SafeBuddy will attack a copy of ${repoPath}:`, ...whatRuns(cfg).map((l) => `  ${l}`)].join(`
`)), !await askPerson(`Allow this for ${hours} hours?`))
      return 1;
    let until = writeSecurityApproval(repoPath, cfg, hours);
    return console.log([`Allowed until ${until}.`, `Saved in ${SECURITY_APPROVAL_FILE}; delete that file to take it back.`].join(`
`)), 0;
  }
  if (verb === "map") {
    let env = TestApp.readOnly(cfg, cfg.app.appDir).env(), { pages, notes } = await findPages(compiler, cfg, cfg.app.appDir, repoPath, env);
    for (let r of accessTable(cfg, pages))
      console.log(`${r.sure ? " " : "?"} ${r.level.padEnd(6)} ${r.page.id}  (${r.why})`);
    console.log('\nRows with "?" are not clear from the code. Write who may use them under `access` in safebuddy.yml.');
    for (let n of notes)
      console.log(n);
    return 0;
  }
  return check("all");
}
export {
  safebuddyCommand
};
