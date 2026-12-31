// packages/compiler/dist/rank.js
var WEIGHTS = { words: 1, file: 1, links: 0.5, history: 0.5 }, HINT = 0.6, FIELD = { name: 3, owner: 1.5, fileName: 1.5, folder: 0.4, doc: 1.2, body: 1 }, K1 = 1.2, B = 0.6, RARITY = 2, STOP = new Set("a an the and or but if then else for with without that this these those from into onto of on in at to by as is are was were be been being it its i we you they he she them our your my me us do does did done dont don doesn t s can could should would will may might must shall have has had not no nor only also just when where why how what which who whose while than so such too very more most much many some any all each every both either new now please want need add adds added fix fixes fixed update updates updated create creates created make makes made use uses used using change changes changed implement implements implemented remove removes removed support supports supported improve improves improved let lets get gets got go goes give show tell find look check allow ensure say says said saying still already yet again although though soon always never sometimes often ever really actually clearly same other another because since until instead well even here there come comes came keep keeps take takes took put puts try tries tried wants wanted cause causes caused problem problems issue issues bug bugs wrong wrongly right correct correctly properly thing things way ways like src lib main java js ts tsx jsx py com org www http https".split(" ")), stems = /* @__PURE__ */ new Map();
function stem(word) {
  let s = stems.get(word);
  return s !== void 0 || (s = word, s.length > 4 && s.endsWith("ies") ? s = `${s.slice(0, -3)}y` : s.length > 4 && /(?:s|x|z|ch|sh)es$/.test(s) ? s = s.slice(0, -2) : s.length > 3 && s.endsWith("s") && !/(?:ss|us|is)$/.test(s) && (s = s.slice(0, -1)), s.length > 5 && s.endsWith("ing") ? s = s.slice(0, -3) : s.length > 4 && s.endsWith("ed") && !s.endsWith("eed") && (s = s.slice(0, -2)), s.length > 4 && s.endsWith("e") && (s = s.slice(0, -1)), s.length > 4 && /([bdfgmnprt])\1$/.test(s) && (s = s.slice(0, -1)), stems.size < 2e5 && stems.set(word, s)), s;
}
var WORD = /[A-Za-z][a-z]+|[A-Z]+(?![a-z])|[a-z]+|\d+/g;
function wordsOf(text) {
  let out = [];
  for (let part of text.match(WORD) ?? [])
    part.length > 1 && out.push(stem(part.toLowerCase()));
  return out;
}
var stopStems = new Set(Array.from(STOP, stem));
function pagesIn(task) {
  return (task.match(/\b(?:GET|POST|PUT|PATCH|DELETE)\s+\/[^\s,;)"'`]*/g) ?? []).map((p) => p.replace(/[.:?!]+$/, "").replace(/\s+/, " "));
}
function queryWords(task) {
  let plain = task.replace(/\b(?:(?:GET|POST|PUT|PATCH|DELETE)\s+)?(\/[\w:{}.-]+){2,}/g, (page) => ` ${page.split("/").filter((p) => p && !/^[:{]/.test(p)).pop() ?? ""} `), words = /* @__PURE__ */ new Map();
  for (let part of plain.match(WORD) ?? []) {
    let w = stem(part.toLowerCase());
    part.length > 1 && !stopStems.has(w) && !words.has(w) && words.set(w, part.toLowerCase());
  }
  return words;
}
function weightsOf(task) {
  let said = /* @__PURE__ */ new Map(), parts = /* @__PURE__ */ new Map();
  for (let name of task.match(/[A-Za-z]+/g) ?? []) {
    let words = wordsOf(name);
    for (let w of words)
      said.set(w, (said.get(w) ?? 0) + 1), parts.set(w, Math.min(parts.get(w) ?? 1 / 0, words.length));
  }
  return new Map(Array.from(said, ([w, n]) => [w, (1 + 0.5 * Math.log(n)) / parts.get(w)]));
}
var texts = /* @__PURE__ */ new WeakMap();
function add(to, text, weight) {
  for (let w of wordsOf(text))
    to.count.set(w, (to.count.get(w) ?? 0) + weight), to.length += weight;
}
function textOf(sym) {
  let t = texts.get(sym);
  return t || (t = { count: /* @__PURE__ */ new Map(), length: 0 }, add(t, sym.name, FIELD.name), add(t, sym.qualifiedName.slice(0, -sym.name.length), FIELD.owner), add(t, sym.docComment, FIELD.doc), add(t, sym.docComment ? sym.body.slice(sym.docComment.length) : sym.body, FIELD.body), texts.set(sym, t), t);
}
function bm25(docs, query, weights) {
  let total = 0, inDocs = /* @__PURE__ */ new Map();
  for (let d of docs.values()) {
    total += d.length;
    for (let q of query)
      d.count.has(q) && inDocs.set(q, (inDocs.get(q) ?? 0) + 1);
  }
  let mean = total / Math.max(1, docs.size) || 1, scores = /* @__PURE__ */ new Map(), matched = /* @__PURE__ */ new Map();
  for (let [key, d] of docs) {
    let score = 0, hits = [];
    for (let q of query) {
      let tf = d.count.get(q);
      if (!tf)
        continue;
      let n = inDocs.get(q) ?? 0, idf = Math.log(1 + (docs.size - n + 0.5) / (n + 0.5));
      score += (weights.get(q) ?? 1) * idf ** RARITY * tf * (K1 + 1) / (tf + K1 * (1 - B + B * d.length / mean)), hits.push(q);
    }
    score > 0 && (scores.set(key, score), matched.set(key, hits));
  }
  return { scores, matched };
}
var isTest = (file) => (
  // Maven and Gradle keep product code here, whatever it is called: `LoadTest.java` can be a feature.
  !/(?:^|\/)src\/main\//.test(file) && (/(?:^|\/)(?:tests?|__tests__|qa|specs?)\//i.test(file) || /\.(?:test|spec)\.[cm]?[jt]sx?$|_(?:test|spec)\.(?:go|rb|py)$/i.test(file) || /Tests?\.(?:java|kt|cs|swift|php)$/.test(file))
), aboutTests = (task) => /\b(?:[Ff]laky|[Ff]ailing|[Bb]roken|[Ss]low)\s+(?:\w+\s+)?(?:tests?|specs?)\b/.test(task) || /(?<!\b(?:load|stress|soak|speed|performance)\s+)(?:\b[Tt]ests?|\b[Ss]pecs?|[a-z0-9_]Tests?)\s+(?:\w+\s+){0,2}(?:fail(?:s|ed|ing)?|flaky|broken|breaks?|times?\s+out)\b/.test(task);
function scaled(scores) {
  let max = 0;
  for (let v of scores.values())
    v > max && (max = v);
  return max > 0 ? new Map(Array.from(scores, ([k, v]) => [k, v / max])) : scores;
}
function fromHistory(graph, query, weights, commits) {
  let docs = /* @__PURE__ */ new Map();
  for (let c of commits) {
    let t = { count: /* @__PURE__ */ new Map(), length: 0 };
    add(t, c.message, 1), docs.set(c, t);
  }
  let { scores } = bm25(docs, query, weights), files = /* @__PURE__ */ new Map();
  for (let [c, score] of scores) {
    let known = c.files.filter((f) => graph.files.has(f) && !isTest(f));
    for (let f of known)
      files.set(f, (files.get(f) ?? 0) + score / Math.sqrt(known.length));
  }
  return scaled(files);
}
function rankSymbols(graph, task, commits = [], hints = []) {
  let asked = queryWords(task), weights = weightsOf(task);
  for (let hint of hints) {
    let words2 = queryWords(hint);
    for (let [w, written] of words2)
      asked.has(w) || (asked.set(w, written), weights.set(w, HINT / words2.size));
  }
  let query = Array.from(asked.keys()), wantsTests = aboutTests(task), damp = (file) => !wantsTests && isTest(file) ? 0.35 : 1, docs = /* @__PURE__ */ new Map(), byFile = /* @__PURE__ */ new Map();
  for (let sym of graph.nodes.values())
    docs.set(sym.id, textOf(sym));
  for (let [file, info] of graph.files) {
    let t = { count: /* @__PURE__ */ new Map(), length: 0 }, cut = file.lastIndexOf("/") + 1;
    add(t, file.slice(cut).replace(/\.\w+$/, ""), FIELD.fileName * 4), add(t, file.slice(0, cut), FIELD.folder);
    let end = 0;
    for (let sym of info.symbolIds.map((id) => graph.nodes.get(id)).filter((s) => !!s).sort((a, b) => a.startLine - b.startLine || b.endLine - a.endLine)) {
      if (sym.endLine <= end)
        continue;
      end = sym.endLine;
      let own = textOf(sym);
      for (let [w, n] of own.count)
        t.count.set(w, (t.count.get(w) ?? 0) + n);
      t.length += own.length;
    }
    byFile.set(file, t);
  }
  let { scores, matched } = bm25(docs, query, weights);
  for (let [id, v] of scores)
    scores.set(id, v * damp(graph.nodes.get(id).filePath)), matched.set(id, matched.get(id).map((w) => asked.get(w)));
  let words = scaled(scores), fileScores = bm25(byFile, query, weights).scores;
  for (let [f, v] of fileScores)
    fileScores.set(f, v * damp(f));
  let files = scaled(fileScores), history = fromHistory(graph, query, weights, commits), seeds = /* @__PURE__ */ new Map(), total = 0;
  for (let [id, v] of words) {
    let s = (v * (0.5 + 0.5 * (files.get(graph.nodes.get(id).filePath) ?? 0))) ** 2;
    seeds.set(id, s), total += s;
  }
  for (let [id, v] of seeds)
    seeds.set(id, v / total);
  let links = scaled(total > 0 ? graph.personalizedPageRank(seeds) : /* @__PURE__ */ new Map()), signals = /* @__PURE__ */ new Map();
  for (let sym of graph.nodes.values())
    signals.set(sym.id, {
      words: words.get(sym.id) ?? 0,
      file: files.get(sym.filePath) ?? 0,
      links: (links.get(sym.id) ?? 0) * damp(sym.filePath),
      history: history.get(sym.filePath) ?? 0
    });
  return { signals, matched, files };
}
function blend(s, w = WEIGHTS) {
  return (s.words * w.words + s.file * w.file + s.links * w.links + s.history * w.history) / (w.words + w.file + w.links + w.history);
}
export {
  WEIGHTS,
  blend,
  isTest,
  pagesIn,
  queryWords,
  rankSymbols,
  wordsOf
};
