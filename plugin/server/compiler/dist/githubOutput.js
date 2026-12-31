// packages/compiler/dist/githubOutput.js
import { capLines, collapseBlank } from "./outputLines.js";
var EMPTY_FIELD = /^(?:labels|assignees|reviewers|projects|milestone|comments|auto-merge|association|description):$|^(?:auto-merge:\tdisabled|(?:edited|draft|prerelease):\tfalse|(?:status|association):\tnone)$/, DECORATION = /^\s*(?:(?:\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)|!\[[^\]]*\]\([^)]*\)|<\/?(?:img|picture|source|details|div|p|br|hr|center|sub|sup)\b[^>]*>)\s*)+$/;
function compactPage(lines) {
  let out = [], fence = "", inComment = !1;
  for (let line of lines) {
    let mark = /^\s*(```+|~~~+)/.exec(line)?.[1] ?? "";
    if (!inComment && mark && (!fence || mark.startsWith(fence)))
      fence = fence ? "" : mark;
    else if (!fence) {
      let text = line;
      if (inComment) {
        let end = text.indexOf("-->");
        if (end < 0)
          continue;
        text = text.slice(end + 3), inComment = !1;
      }
      text = text.replace(/<!--[^]*?-->/g, "");
      let open = text.indexOf("<!--");
      if (open >= 0 && (inComment = !0, text = text.slice(0, open)), EMPTY_FIELD.test(text) || DECORATION.test(text) || text.trim() === "" && line.trim() !== "")
        continue;
      out.push(text);
      continue;
    }
    out.push(line);
  }
  return capLines(collapseBlank(out));
}
function lastReport(lines) {
  return lines.slice(lines.map((l) => /^Refreshing (?:run|checks) status every /.test(l)).lastIndexOf(!0) + 1);
}
function compactChecks(lines) {
  let names = { pass: [], skipping: [] };
  return [...lastReport(lines).filter((l) => {
    let [name, state] = l.split("	");
    return names[state]?.push(name), !(state in names);
  }), ...Object.entries(names).flatMap(([state, n]) => n.length ? [`${state} (${n.length}): ${n.join(", ")}`] : [])];
}
var compactRun = (lines) => lastReport(lines).filter((l) => !/^\s+[✓-] /.test(l));
function plainCiLog(lines) {
  let last = "";
  return lines.flatMap((line) => {
    if (/^section_(?:start|end):\d+:/.test(line))
      return [];
    let m = /^([^\t]+)\t([^\t]*)\t\uFEFF?(?:\d{4}-\d\d-\d\dT[\d:.]+Z ?)?(.*)$/.exec(line);
    if (!m)
      return [line];
    let step = `== ${m[1]} / ${m[2]}`, text = m[3] === "##[endgroup]" ? [] : [m[3]];
    return step === last ? text : (last = step, [step, ...text]);
  });
}
function compactGitHub(command, lines) {
  return /^gh pr checks\b/.test(command) ? compactChecks(lines) : /^gh run\b/.test(command) ? compactRun(lines) : compactPage(lines);
}
var withoutLayout = (json) => json.replace(/("(?:[^"\\]|\\.)*")|\s+/g, "$1"), API_EXTRA = /^(?:node_id|gravatar_id|avatar_url|_links|site_admin|user_view_type|performed_via_github_app)$/, isApiLink = (key, value) => key.endsWith("_url") && typeof value == "string" && /^https:\/\/[^/]+\/(?:api\/v\d|repos|users|orgs|teams|notifications)\b|\{[/?]/.test(value);
function compactJson(command, raw) {
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return typeof value != "object" || value === null ? null : !/^(?:gh|glab) api\b/.test(command) || / (?:--jq|-q|--template|-t)\b/.test(command) || /[:[,]\s*-?\d{16,}/.test(raw) ? { text: withoutLayout(raw), complete: !0 } : { text: JSON.stringify(value, (key, v) => API_EXTRA.test(key) || isApiLink(key, v) ? void 0 : v), complete: !1 };
}
export {
  compactGitHub,
  compactJson,
  plainCiLog
};
