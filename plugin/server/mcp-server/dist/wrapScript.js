// packages/mcp-server/dist/wrapScript.js
import { fileURLToPath } from "node:url";
import { splitScript, UnsupportedScript } from "../../compiler/dist/outputCompress.js";
import { isWrappable } from "./runCommand.js";
var RUNNER = `node "${fileURLToPath(new URL("./cli.js", import.meta.url)).replace(/\\/g, "/")}" run`, MIN_TAIL = 10, OPENS = /^(?:\{|for|while|until|if|select)(?:\s|$)/, CLOSES = /^(?:\}|done|fi)(?:\s|$)/, UNSAFE = /^(?:case|exec|eval|function|alias|trap|source|\.)(?:\s|$)/;
function wrapScript(script, runner, own = []) {
  let segments;
  try {
    segments = splitScript(script);
  } catch (err) {
    if (err instanceof UnsupportedScript)
      return null;
    throw err;
  }
  let edits = [], depth = 0;
  for (let [n, seg] of segments.entries()) {
    let raw = script.slice(seg.start, seg.end), text = raw.trim(), word = text.replace(/^(?:(?:do|then|else|!|time)\s+)+/, "");
    if (UNSAFE.test(word))
      return null;
    if (OPENS.test(word))
      depth++;
    else if (CLOSES.test(word) && --depth < 0)
      return null;
    if (depth > 0 || seg.before === "|" || seg.after === "&" || !isWrappable(text, own))
      continue;
    let flags = "";
    if (seg.after === "|") {
      let next = segments[n + 1], tail = /^tail\s+(?:-n\s*|-)(\d+)$/.exec(script.slice(next.start, next.end).trim());
      if (!tail || Number(tail[1]) < MIN_TAIL || next.after === "|" || next.after === "&")
        continue;
      flags = `--tail ${tail[1]} `;
    }
    let start = seg.start + raw.indexOf(text), command = text.replace(/\s+2>&1$/, "");
    edits.push({ start, end: start + text.length, text: `${runner} ${flags}-- ${command}` });
  }
  if (depth !== 0 || edits.length === 0)
    return null;
  let result = script;
  for (let e of edits.reverse())
    result = result.slice(0, e.start) + e.text + result.slice(e.end);
  return result;
}
function wrapCommand(command, tool = "Bash", own = []) {
  if (tool !== "PowerShell")
    return wrapScript(command, RUNNER, own);
  let m = /^(cd (?:"[^"$`]+"|[\w./\\:-]+) && )?(.+)$/.exec(command.trim());
  return !m || !isWrappable(m[2], own) ? null : `${m[1] ?? ""}${RUNNER} -- ${m[2].replace(/\s+2>&1$/, "")}`;
}
export {
  wrapCommand,
  wrapScript
};
