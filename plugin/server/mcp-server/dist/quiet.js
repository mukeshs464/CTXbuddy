// packages/mcp-server/dist/quiet.js
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
var BUSY = 0.5;
async function cpuUse(ms) {
  let read = () => {
    let idle = 0, all = 0;
    for (let { times } of os.cpus())
      idle += times.idle, all += times.user + times.nice + times.sys + times.idle + times.irq;
    return { idle, all };
  }, a = read();
  await new Promise((r) => setTimeout(r, ms));
  let b = read();
  return b.all > a.all ? 1 - (b.idle - a.idle) / (b.all - a.all) : 0;
}
function busiest() {
  try {
    let run = (file, args) => execFileSync(file, args, { encoding: "utf-8", windowsHide: !0, timeout: 15e3, stdio: ["ignore", "pipe", "ignore"] }), names = (process.platform === "win32" ? run("powershell.exe", [
      "-NoProfile",
      "-Command",
      "$a=@{}; Get-Process | % { $a[$_.Id]=$_.CPU }; Start-Sleep -Milliseconds 700; Get-Process | ? { $_.Id -ne $PID -and $a.ContainsKey($_.Id) } | Group-Object ProcessName | % { $g=$_; [pscustomobject]@{ n=$g.Name; c=($g.Group | % { $_.CPU - $a[$_.Id] } | Measure-Object -Sum).Sum } } | Sort-Object c -Descending | Select-Object -First 3 | % n"
    ]) : run("ps", ["-Ao", "pcpu=,comm="]).split(`
`).map((l) => /^\s*([\d.]+)\s+(.*)$/.exec(l)).sort((a, b) => Number(b?.[1] ?? 0) - Number(a?.[1] ?? 0)).map((m) => m?.[2] ?? "").join(`
`)).split(/\r?\n/).map((l) => path.basename(l.trim())).filter(Boolean);
    return Array.from(new Set(names)).slice(0, 3).join(", ");
  } catch {
    return "";
  }
}
async function waitForQuiet(say, { maxWaitMs = 6e4, use = cpuUse, names = busiest } = {}) {
  let until = Date.now() + maxWaitMs, busy = await use(1500);
  if (busy <= BUSY)
    return null;
  let who = names(), by = who ? ` (most by ${who})` : "";
  for (say(`Other programs use ${Math.round(busy * 100)}% of the processor${by}; waiting up to ${Math.round(maxWaitMs / 1e3)} s for a quieter moment.`); Date.now() < until; )
    if (busy = await use(3e3), busy <= BUSY)
      return null;
  return `other programs used ${Math.round(busy * 100)}% of the processor when the test began${by}, so the times can be too high; close them and run it again for exact numbers`;
}
var real;
function realJava(command) {
  if (process.platform !== "win32" || command !== "java")
    return command;
  if (real === void 0) {
    let { stderr } = spawnSync(command, ["-XshowSettings:properties", "-version"], { encoding: "utf-8", windowsHide: !0 }), home = /^\s*java\.home = (.+?)\s*$/m.exec(stderr ?? "")?.[1], exe = home ? path.join(home, "bin", "java.exe") : "";
    real = fs.existsSync(exe) ? exe : command;
  }
  return real;
}
function raisePriority(pid) {
  if (!(pid === void 0 || process.platform !== "win32"))
    try {
      os.setPriority(pid, os.constants.priority.PRIORITY_ABOVE_NORMAL);
    } catch {
    }
}
export {
  cpuUse,
  raisePriority,
  realJava,
  waitForQuiet
};
