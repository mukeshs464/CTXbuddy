// packages/compiler/dist/tokenizer.js
import { getEncoding } from "../../vendor/js-tiktoken.js";
var encoder = null, words = null, seen = /* @__PURE__ */ new Map(), MAX_SEEN = 1e5;
function getEncoder() {
  return encoder || (encoder = getEncoding("cl100k_base")), encoder;
}
function countTokens(text) {
  if (!text)
    return 0;
  try {
    let enc = getEncoder();
    words ??= new RegExp(enc.patStr, "gu"), seen.size > MAX_SEEN && seen.clear();
    let total = 0;
    for (let word of text.match(words) ?? []) {
      let n = seen.get(word);
      n === void 0 && (n = enc.encode(word, [], []).length, word.length <= 64 && seen.set(word, n)), total += n;
    }
    return total;
  } catch {
    return Math.ceil(text.length / 4);
  }
}
export {
  countTokens
};
