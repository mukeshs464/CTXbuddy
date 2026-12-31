// packages/mcp-server/dist/doctor.js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { hasDiskIndex } from "../../compiler/dist/index.js";
import { readAppConfig } from "./appConfig.js";
import { installCommand } from "./appRun.js";
import { checkApproval, cliCommand, locateJar, locateRunnerJar } from "./devbuddy.js";
import { filterFiles } from "./filters.js";
import { checkFilters } from "./filtersCommand.js";
import { resolveMcpServerDistPath } from "./init.js";
import { uncommitted } from "./perfTools.js";
import { isOurStatusLine } from "./setup.js";
function json(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}
function portFree(port) {
  return new Promise((resolve) => {
    let probe = net.connect({ port, host: "localhost" });
    probe.setTimeout(1e3), probe.once("connect", () => (probe.destroy(), resolve(!1))), probe.once("timeout", () => (probe.destroy(), resolve(!0))), probe.once("error", () => resolve(!0));
  });
}
async function runDoctor(repo, options = {}) {
  let root = path.resolve(repo), at = (...p) => path.join(root, ...p), checks = [], add = (name, ok, detail, fix, state = "fail") => checks.push({ name, state: ok ? "ok" : state, detail, ...ok || !fix ? {} : { fix } }), setup = cliCommand(`setup "${root}"`), [major, minor] = process.versions.node.split(".").map(Number);
  add("Node", major > 20 || major === 20 && minor >= 6, `version ${process.versions.node}`, "Install Node 20.6 or newer.");
  let server = json(at(".mcp.json"))?.mcpServers?.["ctx-compile"]?.args?.[0], ours = resolveMcpServerDistPath();
  add("MCP server", typeof server == "string" && fs.existsSync(server), typeof server != "string" ? "not in .mcp.json" : fs.existsSync(server) ? server : `${server} does not exist`, setup), fs.existsSync(ours) || add("Build", !1, `${ours} does not exist`, "npm run build (in the CTXbuddy folder)");
  let local = json(at(".claude", "settings.local.json")), hooks = local?.hooks ?? {}, have = ["UserPromptSubmit", "PreToolUse", "PostToolUse", "SessionStart"].filter((e) => JSON.stringify(hooks[e] ?? "").includes("mcp-server/dist/hook.js"));
  add("Hooks", have.length === 4, have.length === 4 ? "installed" : `${have.length} of 4 installed; run setup again`, setup, "warn");
  let settings = [local, json(at(".claude", "settings.json")), json(path.join(options.home ?? os.homedir(), ".claude", "settings.json"))], line = settings.map((s) => s?.statusLine?.command).find(Boolean);
  add("Status line", !!line, line ? isOurStatusLine(line) ? "installed (for Claude Code in a terminal)" : "your own" : "none", setup, "warn"), settings.map((s) => s?.disableAllHooks).find((v) => v !== void 0) && add("Hooks allowed", !1, '"disableAllHooks" is set, so hooks and the status line are off', "Remove it from Claude Code's settings.json.", "warn");
  let filters = filterFiles(root);
  if (filters.length > 0) {
    let files = filters.map((f) => f.file).join(", ");
    (await checkFilters(root)).ok ? filters.some((f) => !f.trusted) ? add("Output filters", !1, `${files}: the project's file is not trusted, so it is not used`, cliCommand(`filters trust "${root}"`), "warn") : add("Output filters", !0, files) : add("Output filters", !1, `problems in ${files}`, cliCommand(`filters "${root}"`), "warn");
  }
  let indexed = await hasDiskIndex(root);
  add("Code index", indexed, indexed ? "ready" : "not made yet", "It is made by the first compile_context call.", "warn");
  let java = spawnSync(process.env.DEVBUDDY_JAVA || "java", ["-version"], { encoding: "utf-8", windowsHide: !0 }), javaVersion = Number(/version "(\d+)/.exec(`${java.stderr}${java.stdout}`)?.[1] ?? 0);
  add("Java", javaVersion >= 21, javaVersion ? `version ${javaVersion}` : "not found", "Install Java 21 or newer (needed for diagnose and prove_fix).");
  let jar = locateJar(), built = !!(jar && locateRunnerJar(jar));
  add("DevBuddy", built, built ? String(jar) : jar ? "devbuddy-runner.jar is missing" : "not built", "In the devbuddy folder: runner/mvnw -f runner/pom.xml install, then agent/mvnw -f agent/pom.xml package. Or set DEVBUDDY_JAR.");
  let file = at("devbuddy.yml");
  if (!fs.existsSync(file))
    add("devbuddy.yml", !1, "missing", setup);
  else
    try {
      let cfg = readAppConfig(file), start = cfg.command ?? cfg.jar;
      if (add("devbuddy.yml", !cfg.local || !!start, start ? `${start} on port ${cfg.port}` : "no start command", `Set start.command in ${file}`), cfg.local) {
        let install = installCommand(cfg.appDir);
        install && add("Packages", !1, "not installed", `${install.split(" ").slice(0, 2).join(" ")} (in ${cfg.appDir})`);
        let free = await portFree(cfg.port);
        add("Port", free, `${cfg.port} is ${free ? "free" : "in use"}`, "Stop the program that uses it, or change target.port.");
      }
      add("Tests", !!cfg.testCommand, cfg.testCommand ?? "none", `Set test.command in ${file}; without it prove_fix cannot check them.`, "warn");
    } catch (e) {
      add("devbuddy.yml", !1, e.message, `Fix ${file}`);
    }
  let refusal = await checkApproval(root, ["*"]);
  add("Approval", !refusal, refusal ? / expired at /.test(refusal) ? "expired" : "none for load tests" : "load tests allowed", cliCommand(`approve --repo "${root}" --endpoint "*" --hours 8`), "warn");
  let dirty = uncommitted(root);
  return add("Git", !dirty, dirty ?? "clean", void 0, "warn"), checks;
}
function formatChecks(repo, checks) {
  let mark = { ok: "ok  ", warn: "note", fail: "FAIL" }, bad = checks.filter((c) => c.state === "fail").length;
  return [
    `[ctx-compile doctor] ${path.resolve(repo)}`,
    ...checks.flatMap((c) => [`  ${mark[c.state]}  ${c.name}: ${c.detail}`, ...c.fix ? [`        fix: ${c.fix}`] : []]),
    bad ? `${bad} problem${bad === 1 ? "" : "s"} to fix.` : "Everything needed is in place."
  ].join(`
`);
}
export {
  formatChecks,
  portFree,
  runDoctor
};
