import fs from "node:fs";
import path from "node:path";
import { classifyCommand, matchesCommand, printedCommands, type OutputFilter } from "@ctx-compile/compiler/output";
import { ownFilters } from "./filters.js";

/**
 * True for a plain test, build, lint or type-check command: no operators, no quoting,
 * no watch mode. `run` accepts nothing else, so allowing it does not allow other commands,
 * except those the user named with `wrap: true` in their own filter file.
 */
export function isWrappable(command: string, own: readonly OutputFilter[] = []): boolean {
  const cmd = command.trim().replace(/\s+2>&1$/, "");
  if (!/^[\w@%+=:,./\\ -]+$/.test(cmd)) return false;
  const plain = printedCommands(cmd).commands[0]?.text ?? "";
  const mine = own.filter((f) => matchesCommand(f, plain));
  if (mine.some((f) => f.raw)) return false;
  if (mine.some((f) => f.wrap)) return true;
  if (/(?:^|\s)(?:-w|--watch\S*|watch|--ui|(?:--)?serve\S*|dev|start)(?:\s|$)/.test(cmd)) return false;
  if (/^(?:docker|terraform)\b/.test(cmd)) return false; // shortened after the run, never run by us
  const kind = classifyCommand(cmd);
  // `gh pr checks` only reads, and it ends with an error whenever a check has failed.
  return kind === "test" || kind === "build" || (kind === "github" && plain.startsWith("gh pr checks"));
}

/** False only on Windows without Git Bash, where Claude has PowerShell alone. */
export const hasBash = (): boolean => process.platform !== "win32" || shellFor() !== true;

function shellFor(): string | true {
  // On Windows prefer Git Bash when the caller runs in it, so "./mvnw" works as typed.
  const shell = process.env.SHELL;
  if (shell && /bash(?:\.exe)?$/i.test(shell) && path.isAbsolute(shell)) return shell;
  // An MCP server is not started from a shell, but the command was written for one.
  const gitBash = process.env.CLAUDE_CODE_GIT_BASH_PATH ?? "C:\\Program Files\\Git\\bin\\bash.exe";
  return process.platform === "win32" && fs.existsSync(gitBash) ? gitBash : true;
}

/** Runs a command that `isWrappable` accepts, and stops it with all it started when it takes too long. */
export async function runPlain(command: string, cwd: string, timeoutMs?: number): Promise<{ code: number; raw: string; timedOut: boolean }> {
  const { spawn, spawnSync } = await import("node:child_process");
  const chunks: Buffer[] = [];
  let timedOut = false;
  const code = await new Promise<number>((resolve) => {
    const child = spawn(command, { cwd, shell: shellFor(), stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: timeoutMs !== undefined && process.platform !== "win32" });
    const timer = timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
          else if (child.pid) process.kill(-child.pid, "SIGKILL");
        }, timeoutMs)
      : undefined;
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => chunks.push(d));
    const done = (c: number) => (clearTimeout(timer), resolve(c));
    child.on("error", (err) => {
      chunks.push(Buffer.from(`${err.message}\n`));
      done(127);
    });
    child.on("close", (c) => done(c ?? 1));
  });
  return { code, raw: Buffer.concat(chunks).toString("utf-8"), timedOut };
}

/**
 * Runs the command, prints its shortened output, and returns its own exit code.
 * `tail` is the number of lines the caller will keep, so savings are measured against those.
 */
export async function runCommand(command: string, tail?: number): Promise<number> {
  if (!isWrappable(command, await ownFilters(process.cwd()).catch(() => []))) {
    console.error(
      `ctx-compile run: only plain test, build, lint and type-check commands are accepted, and those with "wrap: true" in your own filters; got: ${command}`
    );
    return 2;
  }
  const shrink = import("./shrink.js"); // loads while the command runs
  const { code, raw } = await runPlain(command, process.cwd());
  const short = await (await shrink).shrinkOutput(command, raw, process.cwd(), tail).catch(() => null);
  process.stdout.write(`${(short ?? raw).trimEnd()}\n`);
  return code;
}
