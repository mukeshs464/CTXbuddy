// packages/mcp-server/dist/tidyResult.js
import { compressOutput } from "../../compiler/dist/outputCompress.js";
import { foldRepeats, newWindow } from "../../compiler/dist/repeats.js";
var NEVER_FOLDED = /* @__PURE__ */ new Set(["test", "build", "install", "git-status", "git"]), MIN_CHARS = 600;
function callKey(tool, input) {
  let what = tool === "Read" ? String(input.file_path ?? "") : JSON.stringify(input.command ?? input);
  return `${tool}:${what}`.replace(/\s+/g, " ").slice(0, 300);
}
function callLabel(tool, input) {
  let file = typeof input.file_path == "string" ? input.file_path.split(/[\\/]/).slice(-2).join("/") : "", what = String(input.command ?? (file || (input.pattern ?? input.task ?? ""))).replace(/[\s[\]]+/g, " ").trim();
  return `${/^(?:Bash|PowerShell)$/.test(tool) ? "" : `${tool.split("__").pop()} `}${what.length > 60 ? `${what.slice(0, 57)}...` : what}`.trim();
}
function tidyText(tool, input, raw, memory, filters = []) {
  let connector = tool.startsWith("mcp__"), command = typeof input.command == "string" ? input.command : tool === "Grep" ? "grep -rn x ." : tool === "Glob" ? "find . -name x" : connector ? "aws x" : "", ruled = command && (!connector || /^\s*[[{]/.test(raw)) ? compressOutput(command, raw, filters) : null, first = ruled?.changed && ruled.kind ? { text: ruled.text, kind: connector ? "connector" : ruled.kind, complete: ruled.complete, ruled: ruled.text, folded: !1 } : { text: raw, kind: null, complete: !0, ruled: raw, folded: !1 };
  if (!memory || first.text.length < MIN_CHARS || NEVER_FOLDED.has(ruled?.kind ?? "") || memory.askedAgain(callKey(tool, input)))
    return first;
  let text = foldRepeats(first.text, memory, "Make the same call again to get them.");
  return !text || text.length > first.text.length * 0.9 ? first : { ...first, text, kind: first.kind ?? "repeat", folded: !0 };
}
function tidyFile(filePath, content, startLine, memory) {
  if (content.length < MIN_CHARS || memory.askedAgain(callKey("Read", { file_path: filePath })))
    return null;
  let window = newWindow(content, memory);
  if (!window)
    return null;
  let lines = content.split(`
`), kept = lines.slice(window.from, window.to + 1);
  if (kept.join(`
`).length > content.length * 0.7)
    return null;
  let at = (i) => startLine + i, left = [
    ...window.from > 0 ? [`${at(0)}-${at(window.from - 1)}`] : [],
    ...window.to < lines.length - 1 ? [`${at(window.to + 1)}-${at(lines.length - 1)}`] : []
  ].join(" and ");
  return {
    content: kept.join(`
`),
    startLine: at(window.from),
    numLines: kept.length,
    note: `ctx-compile: lines ${left} of ${filePath} are left out, because this chat already shows them unchanged. To see them again, read the file with offset ${at(0)}.`
  };
}
export {
  callKey,
  callLabel,
  tidyFile,
  tidyText
};
