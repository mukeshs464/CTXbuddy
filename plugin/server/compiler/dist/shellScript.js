// packages/compiler/dist/shellScript.js
var UnsupportedScript = class extends Error {
};
function skipNested(s, i) {
  if (s[i] === "'") {
    let end = s.indexOf("'", i + 1);
    if (end < 0)
      throw new UnsupportedScript();
    return end + 1;
  }
  if (s[i] === '"') {
    for (let j = i + 1; j < s.length; ) {
      if (s[j] === '"')
        return j + 1;
      if (s[j] === "`")
        throw new UnsupportedScript();
      s[j] === "\\" ? j += 2 : s[j] === "$" && s[j + 1] === "(" ? j = skipNested(s, j + 1) : j++;
    }
    throw new UnsupportedScript();
  }
  if (s[i + 1] === "(" || s[i + 1] === ")")
    throw new UnsupportedScript();
  for (let j = i + 1; j < s.length; ) {
    if (s[j] === ")")
      return j + 1;
    if (s[j] === "`" || s.startsWith("<<", j))
      throw new UnsupportedScript();
    s[j] === "\\" ? j += 2 : s[j] === "'" || s[j] === '"' || s[j] === "(" ? j = skipNested(s, j) : j++;
  }
  throw new UnsupportedScript();
}
function splitScript(s) {
  let out = [], heredocs = [], start = 0, before = "", i = 0, cut = (op, length) => {
    out.push({ start, end: i, before, after: op }), i += length, start = i, before = op;
  };
  for (; i < s.length; ) {
    let c = s[i];
    if (c === "\\")
      i += 2;
    else if (c === "'" || c === '"' || c === "(")
      i = skipNested(s, i);
    else {
      if (c === "`" || c === ")")
        throw new UnsupportedScript();
      if (c === "#" && (i === 0 || /[\s;&|]/.test(s[i - 1])))
        for (; i < s.length && s[i] !== `
`; )
          i++;
      else if (s.startsWith("<<<", i))
        i += 3;
      else if (s.startsWith("<<", i)) {
        let m = /^<<(-?)[ \t]*(?:'([\w.-]+)'|"([\w.-]+)"|\\?([\w.-]+))/.exec(s.slice(i, i + 200));
        if (!m)
          throw new UnsupportedScript();
        heredocs.push({ word: m[2] ?? m[3] ?? m[4], dash: m[1] === "-" }), i += m[0].length;
      } else if (c === `
`) {
        cut(`
`, 1);
        for (let { word, dash } of heredocs.splice(0))
          for (; ; ) {
            if (i >= s.length)
              throw new UnsupportedScript();
            let eol = s.indexOf(`
`, i), line = s.slice(i, eol < 0 ? s.length : eol).replace(/\r$/, "");
            if (i = eol < 0 ? s.length : eol + 1, (dash ? line.replace(/^\t+/, "") : line) === word)
              break;
          }
        start = i;
      } else if (c === ";") {
        if (s[i + 1] === ";")
          throw new UnsupportedScript();
        cut(";", 1);
      } else s.startsWith("&&", i) || s.startsWith("||", i) ? cut(s.slice(i, i + 2), 2) : c === "|" ? cut("|", s[i + 1] === "&" ? 2 : 1) : c === "&" && !/[<>]/.test(s[i - 1] ?? "") && s[i + 1] !== ">" ? cut("&", 1) : i++;
    }
  }
  if (heredocs.length)
    throw new UnsupportedScript();
  return out.push({ start, end: s.length, before, after: "" }), out;
}
var SILENT = /^(?:cd|mkdir|rm|mv|cp|touch|chmod|export|set|unset|sleep|true|:|echo|printf)(?:\s|$)/, CONTROL = /^(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|select|function|exec|eval|source|trap|\.|[{}!])(?:\s|$)/, PAGER = /^(?:cat|(?:head|tail)(?:\s+-(?:n\s*)?\d+)?)$/, QUOTED = /"(?:[^"\\]|\\[^])*"|'[^']*'/g, withoutPrefix = (text) => text.replace(/^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s+)+/, "").replace(/\s+2>\s*(?:&1|\/dev\/null)/g, "");
function printedCommands(script) {
  let segments;
  try {
    segments = splitScript(script);
  } catch (err) {
    if (!(err instanceof UnsupportedScript))
      throw err;
    return { commands: script.split(/&&|\|\|?|;|\n/).map((p) => withoutPrefix(p.trim())).filter((p) => p && !SILENT.test(p)).map((text) => ({ text, cut: !1 })), whole: !1 };
  }
  let commands = [], whole = !0;
  for (let [i, seg] of segments.entries()) {
    let text = withoutPrefix(script.slice(seg.start, seg.end).trim());
    if (!text || text.startsWith("#"))
      continue;
    if (seg.before === "|" && PAGER.test(text)) {
      let source = commands.at(-1);
      source && !text.startsWith("cat") && (source.cut = !0);
      continue;
    }
    let next = segments[i + 1], paged = seg.after === "|" && PAGER.test(script.slice(next.start, next.end).trim());
    (seg.before === "|" || seg.after === "|" && !paged || seg.after === "&" || CONTROL.test(text) || /[>(]/.test(text.replace(QUOTED, ""))) && (whole = !1), SILENT.test(text) || commands.push({ text, cut: !1 });
  }
  return { commands, whole };
}
export {
  UnsupportedScript,
  printedCommands,
  splitScript
};
