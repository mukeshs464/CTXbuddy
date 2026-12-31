// packages/compiler/dist/repeats.js
var NUMBERED = /^\s*(\d{1,6})(?:\t|→|:|-)\s?/, REPEAT_NOTE = /\[ctx-compile: \d+ lines? left out here; this chat already shows/;
function hash(text) {
  let a = 2166136261, b = 2654435769;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 16777619), b = Math.imul(b ^ c, 1540483477) + (b >>> 13);
  }
  return (a >>> 0).toString(36) + "." + (b >>> 0).toString(36);
}
function lineKeys(text) {
  let lines = text.split(`
`), keys = [], before = NUMBERED.exec(lines[0]);
  for (let i = 1; i < lines.length; i++) {
    let now = NUMBERED.exec(lines[i]), counted = before && now && Number(now[1]) === Number(before[1]) + 1, a = counted ? lines[i - 1].slice(before[0].length) : lines[i - 1], b = counted ? lines[i].slice(now[0].length) : lines[i];
    keys.push(hash(`${a.trimEnd()}
${b.trimEnd()}`)), before = now;
  }
  return keys;
}
function repeatedRuns(text, shown) {
  let lines = text.split(`
`), keys = lineKeys(text), runs = [];
  for (let i = 0; i < keys.length; i++) {
    if (!shown.has(keys[i]))
      continue;
    let first = i;
    for (; i + 1 < keys.length && shown.has(keys[i + 1]); )
      i++;
    let last = i + 1;
    if (last - first + 1 < 8)
      continue;
    let chars = 0;
    for (let l = first; l <= last; l++)
      chars += lines[l].trim().length;
    chars >= 600 && runs.push([first, last]);
  }
  return runs;
}
function foldRepeats(text, shown, again) {
  let runs = repeatedRuns(text, shown);
  if (runs.length === 0)
    return null;
  let lines = text.split(`
`), keys = shown.where ? lineKeys(text) : [], out = [], at = 0;
  for (let [first, last] of runs) {
    out.push(...lines.slice(at, first + 1));
    let left = last - first - 1, where = shown.where?.(keys[first]);
    out.push(`[ctx-compile: ${left} lines left out here; this chat already shows them, unchanged${where ? `, in the result of: ${where}` : ""}. ${again}]`), at = last;
  }
  return out.push(...lines.slice(at)), out.join(`
`);
}
function newWindow(text, shown, around = 3) {
  let runs = repeatedRuns(text, shown);
  if (runs.length === 0)
    return null;
  let count = text.split(`
`).length, start = runs[0][0] === 0 ? runs[0][1] + 1 : 0, end = runs[runs.length - 1][1] === count - 1 ? runs[runs.length - 1][0] - 1 : count - 1;
  return start === 0 && end === count - 1 ? null : start > end ? { from: 0, to: Math.min(count - 1, around - 1) } : { from: Math.max(0, start - around), to: Math.min(count - 1, end + around) };
}
export {
  REPEAT_NOTE,
  foldRepeats,
  lineKeys,
  newWindow,
  repeatedRuns
};
