// packages/mcp-server/dist/shrink.js
import { compressOutput } from "../../compiler/dist/outputCompress.js";
import { forgetChat, loadMemory, saveShown } from "./chatMemory.js";
import { ownFilters } from "./filters.js";
import { recordSavingLater, saveRawOutput } from "./store.js";
import { callKey, callLabel, tidyFile, tidyText } from "./tidyResult.js";
async function shrinkOutput(command, raw, cwd, tail) {
  let result = compressOutput(command, raw, await ownFilters(cwd).catch(() => []));
  if (!result.changed || !result.kind)
    return null;
  let shown = tail ? raw.trimEnd().split(`
`).slice(-tail).join(`
`) : raw;
  if (tail && result.text.length >= shown.length)
    return null;
  let text = result.complete ? result.text : `${result.text}
[ctx-compile: shortened; full output in ${await saveRawOutput(raw)}]`;
  return !result.complete && text.length >= shown.length ? null : (await recordSavingLater({ at: (/* @__PURE__ */ new Date()).toISOString(), cwd, kind: result.kind, before: shown, after: text }), text);
}
async function shrinkResult(call, raw) {
  let { tool, input, cwd, session, agent } = call, memory = session ? await loadMemory(session, agent).catch(() => null) : null, key = callKey(tool, input), result = tidyText(tool, input, raw, memory, await ownFilters(cwd).catch(() => [])), text = result.text;
  if (!result.complete) {
    let note = `[ctx-compile: shortened; full output in ${await saveRawOutput(raw)}]`;
    text = `${text}
${note}`;
  }
  let shorter = result.kind !== null && text.length < raw.length, shown = shorter ? text : raw;
  if (session) {
    let typed = typeof input.command == "string" && input.command.length > 600 ? `${input.command}
` : "";
    await saveShown(session, agent, { shown: typed + shown, label: callLabel(tool, input), ...result.folded && shorter ? { shortened: key } : { asked: key } }).catch(() => {
    });
  }
  return shorter ? (await recordSavingLater({ at: (/* @__PURE__ */ new Date()).toISOString(), cwd, kind: result.kind, before: raw, after: text }), text) : null;
}
async function shrinkFile(call, file) {
  let { session, agent, cwd } = call;
  if (!session)
    return null;
  let memory = await loadMemory(session, agent).catch(() => null);
  if (!memory)
    return null;
  let key = callKey("Read", { file_path: file.filePath }), part = tidyFile(file.filePath, file.content, file.startLine, memory);
  if (await saveShown(session, agent, { shown: part?.content ?? file.content, label: callLabel("Read", { file_path: file.filePath }), ...part ? { shortened: key } : { asked: key } }).catch(() => {
  }), !part)
    return null;
  let { note, ...rest } = part;
  return await recordSavingLater({ at: (/* @__PURE__ */ new Date()).toISOString(), cwd, kind: "file", before: file.content, after: `${part.content}
${note}` }), { file: { ...file, ...rest }, note };
}
export {
  forgetChat,
  shrinkFile,
  shrinkOutput,
  shrinkResult
};
