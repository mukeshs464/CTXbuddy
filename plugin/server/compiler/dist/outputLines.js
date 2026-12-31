// packages/compiler/dist/outputLines.js
var ERROR_RE = /\b(?:\w*error|\w*exception|errors|fail|failed|failure|failures|panic|fatal|expected|actual|received|assert\w*|cannot|undefined|traceback)\b|✖|✗|✕|×|^not ok/i;
function plainLines(raw) {
  return raw.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/\r+\n/g, `
`).split(`
`).map((line) => line.slice(line.lastIndexOf("\r") + 1));
}
function collapseBlank(lines) {
  return lines.filter((line, i) => line !== "" || i > 0 && lines[i - 1] !== "");
}
var cleanLines = (raw) => collapseBlank(plainLines(raw).map((line) => line.trimEnd()));
function capLines(lines, head = 60, tail = 60, slack = 20) {
  if (lines.length <= head + tail + slack)
    return lines;
  let out = lines.slice(0, head), tailStart = lines.length - tail, keptErrors = 0, gap = 0, closeGap = () => {
    gap > 0 && out.push(`(${gap} line${gap === 1 ? "" : "s"} left out)`), gap = 0;
  };
  for (let line of lines.slice(head, tailStart))
    keptErrors < 80 && ERROR_RE.test(line) ? (closeGap(), keptErrors++, out.push(line)) : gap++;
  return closeGap(), [...out, ...lines.slice(tailStart)];
}
function collapseRepeats(lines) {
  let out = [];
  for (let i = 0; i < lines.length; ) {
    let n = 1;
    for (; i + n < lines.length && lines[i + n] === lines[i]; )
      n++;
    out.push(n > 2 ? `${lines[i]} (x${n})` : lines[i]), n === 2 && out.push(lines[i]), i += n;
  }
  return out;
}
function onRuns(lines, re, rewrite, min = 2) {
  let out = [];
  for (let i = 0; i < lines.length; ) {
    let rows = [];
    for (let m = re.exec(lines[i]); m; m = i + rows.length < lines.length ? re.exec(lines[i + rows.length]) : null)
      rows.push(m);
    out.push(...rows.length >= min ? rewrite(rows) : lines.slice(i, i + Math.max(1, rows.length))), i += Math.max(1, rows.length);
  }
  return out;
}
function foldPaths(paths, { separator = " ", keepOrder = !1 } = {}) {
  let groups = [], open = /* @__PURE__ */ new Map();
  for (let p of paths) {
    let dir = p.slice(0, p.lastIndexOf("/", p.length - 2) + 1), names = open.get(dir);
    names || (keepOrder && open.clear(), names = [], open.set(dir, names), groups.push({ dir, names })), names.push(p.slice(dir.length));
  }
  return groups.map(({ dir, names }) => dir && names.length > 1 ? `${dir}: ${names.join(separator)}` : dir + names.join(separator));
}
export {
  ERROR_RE,
  capLines,
  cleanLines,
  collapseBlank,
  collapseRepeats,
  foldPaths,
  onRuns,
  plainLines
};
