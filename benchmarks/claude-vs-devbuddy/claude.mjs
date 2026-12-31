/** Starts Claude Code for one ticket, and reads what it did from its output. */
import { execFileSync, spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const newestFirst = (files) => files.map((f) => ({ f, at: fs.statSync(f).mtimeMs })).sort((a, b) => b.at - a.at).map(({ f }) => f);

/** The one named, else the one on the PATH, else the one inside the Claude desktop app (Windows). */
export function findClaude(named) {
  if (named) return fs.existsSync(named) ? path.resolve(named) : null;
  const win = process.platform === "win32";
  const onPath = spawnSync(win ? "where.exe" : "which", ["claude"], { encoding: "utf-8", windowsHide: true }).stdout?.split(/\r?\n/).filter(Boolean) ?? [];
  const found = win ? onPath.find((f) => /\.exe$/i.test(f)) ?? onPath.find((f) => /\.cmd$/i.test(f)) : onPath[0];
  if (found || !win) return found ?? null;
  const app = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "Claude-Data");
  const inside = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).map((d) => path.join(dir, d)) : []);
  const files = inside(app).flatMap((d) => inside(path.join(d, "claude-code"))).filter((d) => fs.statSync(d).isDirectory()).flatMap(inside).map((d) => path.join(d, "claude.exe"));
  return newestFirst(files.filter((f) => fs.existsSync(f)))[0] ?? null;
}

/** A .mjs file is a stand-in for Claude, for testing the runner. Installed by npm on Windows, Claude is a .cmd file, which needs a shell. */
function command(claude, args) {
  if (/\.mjs$/.test(claude)) return [process.execPath, [claude, ...args], {}];
  if (!/\.cmd$/i.test(claude)) return [claude, args, {}];
  const quoted = (a) => `"${a}"`;
  return [quoted(claude), args.map(quoted), { shell: true }];
}

export function signedIn(claude) {
  const [file, args, options] = command(claude, ["auth", "status"]);
  const { stdout } = spawnSync(file, args, { ...options, encoding: "utf-8", windowsHide: true, timeout: 60_000 });
  return /"loggedIn":\s*true/.test(stdout ?? "");
}

/**
 * The same Claude on every side: no personal settings, instructions, plugins or other servers, no web.
 * It may run commands without asking, because nobody is there to answer.
 */
export function claudeArgs({ mcpFile, tools, deny, model, maxUsd }) {
  const builtIn = "Bash,PowerShell,Read,Edit,Write,Glob,Grep";
  return [
    ...["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence"],
    ...["--setting-sources", "project", "--strict-mcp-config", "--mcp-config", mcpFile],
    ...["--tools", builtIn, "--permission-mode", "acceptEdits", "--allowedTools", [builtIn, ...tools].join(",")],
    ...(deny.length ? ["--disallowedTools", deny.join(",")] : []),
    ...(model ? ["--model", model] : []),
    ...["--max-budget-usd", String(maxUsd)],
  ];
}

/** Resolves with everything Claude printed. `minutes` over: stopped, with all it started. */
export function askClaude(claude, args, { prompt, cwd, minutes }) {
  const [file, all, options] = command(claude, args);
  // Memory notes from one run must not reach the next.
  const env = { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" };
  // Set when this is started from inside Claude Code; it would make the new one think it is a part of it.
  for (const name of ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SESSION_ID"]) delete env[name];
  return new Promise((resolve) => {
    const win = process.platform === "win32";
    const p = spawn(file, all, { ...options, cwd, env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true, detached: !win });
    let out = "";
    let errors = "";
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      if (win) spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      else process.kill(-p.pid, "SIGKILL");
    }, minutes * 60_000);
    const end = (extra) => {
      clearTimeout(timer);
      resolve({ out, errors: (errors + (extra ?? "")).trim(), late });
    };
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (errors += d));
    p.stdin.on("error", () => undefined);
    p.on("error", (e) => end(e.message));
    p.on("close", () => end());
    // Through its input, so that no shell reads the ticket.
    p.stdin.end(prompt);
  });
}

const STOPPED = /usage limit|hit your .{0,40}limit|limit reached|rate.?limit|not logged in|\/login|invalid api key|authentication|credit balance|overloaded/i;

/** The last JSON object with "fixed" in Claude's answer. */
export function readClaim(answer) {
  for (const text of (answer.match(/\{[^{}]*"fixed"[^{}]*\}/g) ?? []).reverse()) {
    try {
      const { fixed, cause, beforeMs, afterMs } = JSON.parse(text);
      if (typeof fixed === "boolean") return { fixed, cause: String(cause ?? ""), beforeMs: beforeMs ?? null, afterMs: afterMs ?? null };
    } catch {
      // Not the line that was asked for.
    }
  }
  return null;
}

/**
 * What a run cost, what it claimed and which tools it used. `stopped`: Claude could not work (a usage
 * limit, no sign-in), which says nothing about the ticket, so the run does not count.
 */
export function readRun({ out, errors, late }) {
  const events = out.split("\n").flatMap((line) => {
    try {
      return line.startsWith("{") ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
  const used = events.filter((e) => e.type === "assistant").flatMap((e) => (e.message?.content ?? []).filter((c) => c.type === "tool_use"));
  const tools = {};
  for (const { name } of used) tools[name] = (tools[name] ?? 0) + 1;
  // The answers are in this folder. A run that went there does not count.
  const peeked = used.some(({ input }) => /claude-vs-devbuddy/i.test(JSON.stringify(input ?? {})));
  const result = events.findLast((e) => e.type === "result");
  if (!result && !late) return { stopped: errors.slice(-300) || "Claude gave no answer" };
  const answer = result?.result ?? "";
  const models = Object.entries(result?.modelUsage ?? {});
  const failed = answer || errors;
  if (result?.is_error && failed && (models.length === 0 || STOPPED.test(failed))) return { stopped: failed.slice(0, 300) };
  const sum = (...names) => models.reduce((n, [, u]) => n + names.reduce((m, k) => m + (u[k] ?? 0), 0), 0);
  return {
    claim: readClaim(answer),
    models: models.map(([name]) => name),
    sent: sum("inputTokens", "cacheReadInputTokens", "cacheCreationInputTokens"),
    output: sum("outputTokens"),
    cost: result?.total_cost_usd ?? null,
    turns: result?.num_turns ?? null,
    minutes: result ? Number((result.duration_ms / 60_000).toFixed(1)) : null,
    tools,
    peeked,
    ...(late ? { ended: "out of time" } : result.is_error || result.subtype !== "success" ? { ended: result.subtype } : {}),
  };
}

/** A shop that a run left on its own port would slow down the measurement. Only that shop is stopped. */
export function stopLeftover(port) {
  try {
    if (process.platform === "win32") {
      const script = `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction Stop | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { $p = Get-CimInstance Win32_Process -Filter "ProcessId=$_"; if ($p.CommandLine -match 'server\\.js') { Stop-Process -Id $_ -Force } }`;
      execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { stdio: "ignore", windowsHide: true, timeout: 30_000 });
    } else {
      for (const pid of execFileSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], { encoding: "utf-8" }).split("\n").filter(Boolean)) {
        if (/server\.js/.test(execFileSync("ps", ["-o", "command=", "-p", pid], { encoding: "utf-8" }))) process.kill(Number(pid));
      }
    }
  } catch {
    // Nothing listens there.
  }
}
