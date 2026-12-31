// packages/mcp-server/dist/safebuddy/answers.js
var LOGIN_PLACE = /\/(?:log-?in|sign-?in|auth|session)\b/i;
function turnedAway(a) {
  return a.status === 401 || a.status === 403 ? !0 : a.status >= 300 && a.status < 400 ? LOGIN_PLACE.test(String(a.headers.location ?? "")) : a.status === 200 && /<input[^>]+type=["']?password/i.test(a.text) && !/log-?out|sign-?out/i.test(a.text);
}
function saysFailed(json) {
  if (typeof json != "object" || json === null || Array.isArray(json))
    return !1;
  let o = json;
  return o.success === !1 || o.ok === !1 || typeof o.status == "string" && /^(?:fail|failed|error|denied|unauthorized|forbidden)$/i.test(o.status) ? !0 : !!o.error && !("data" in o);
}
function worked(a) {
  return turnedAway(a) || saysFailed(a.json) ? !1 : a.status >= 200 && a.status < 400;
}
var MIN_LENGTH = 5, DATE = /^\d{4}-\d\d-\d\d(?:[T ][\d:.]+(?:Z|[+-]\d\d:?\d\d)?)?$/;
function textsOf(a) {
  let texts = read.get(a);
  return texts || read.set(a, texts = findTexts(a)), texts;
}
var read = /* @__PURE__ */ new WeakMap();
function findTexts(a) {
  let out = /* @__PURE__ */ new Set(), add = (s) => {
    let t = s.replace(/\s+/g, " ").trim();
    t.length >= MIN_LENGTH && t.length <= 300 && !DATE.test(t) && out.add(t);
  };
  if (a.json !== void 0) {
    let walk = (v) => {
      typeof v == "string" ? add(v) : typeof v == "object" && v !== null && Object.values(v).forEach(walk);
    };
    return walk(a.json), out;
  }
  if (!/html/i.test(a.type))
    return out;
  let visible = a.text.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ");
  for (let part of visible.split(/<[^>]*>/))
    add(part);
  for (let [, value] of visible.matchAll(/<input\b(?![^>]*type=["']?hidden)[^>]*\bvalue="([^"]*)"/gi))
    add(value);
  return out;
}
var inBoth = (a, b) => [...a].filter((x) => b.has(x));
function steady(a) {
  return (a.json !== void 0 ? JSON.stringify(a.json) : [...textsOf(a)].join(`
`)).replace(/\bsb[abx][0-9a-z]{8}\b/g, "<marker>").replace(/\d{4}-\d\d-\d\d[T ][\d:.]+(?:Z|[+-]\d\d:?\d\d)?/g, "<time>").replace(/\b(?:[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{16,}|1[6-9]\d{8,11})\b/gi, "<id>");
}
var sameContent = (a, b) => a.status === b.status && steady(a) === steady(b) && steady(a).length > 2;
export {
  inBoth,
  sameContent,
  steady,
  textsOf,
  turnedAway,
  worked
};
