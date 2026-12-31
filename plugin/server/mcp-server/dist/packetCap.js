// packages/mcp-server/dist/packetCap.js
import { formatOtherPlaces, itemHeader } from "../../compiler/dist/index.js";
var CHARS_PER_TOKEN = 4.5;
function defaultMaxChars(tokenBudget = 4e3) {
  return Math.min(4e4, Math.round(tokenBudget * CHARS_PER_TOKEN));
}
function formatItemBlock(item) {
  return `${itemHeader(item)}
${item.content}`;
}
function buildOmittedFooter(keptCount, totalCount, maxChars, omittedIds) {
  let idList = omittedIds.join(", ");
  return [
    `// [INLINE CAP: kept ${keptCount}/${totalCount} symbols within ${maxChars} chars to avoid disk spooling]`,
    `// Omitted symbolIds (batch-expand via expand_symbols): ${idList}`
  ].join(`
`);
}
function capFormattedPacket(result, maxChars = defaultMaxChars(result.tokenBudget)) {
  if (result.formattedPacket.length <= maxChars || result.items.length === 0)
    return result.formattedPacket;
  let firstBlockIdx = result.formattedPacket.indexOf(`
// [`), header = firstBlockIdx !== -1 ? result.formattedPacket.slice(0, firstBlockIdx).trimEnd() : [
    "# Compiled Context Packet",
    `- Task: ${result.task}`,
    `- Budget: ${result.usedTokens} / ${result.tokenBudget} tokens (raw baseline: ${result.rawBaselineTokens} tokens, saved ${result.savingsPercent}%)`
  ].join(`
`), blocks = result.items.map(formatItemBlock), places = formatOtherPlaces(result.otherPlaces ?? []).trim(), kept = /* @__PURE__ */ new Set(), render = (indexes) => {
    let omittedIds = result.items.filter((_, i) => !indexes.has(i)).map((item) => item.symbolId), parts = [header, ...blocks.filter((_, i) => indexes.has(i))];
    return omittedIds.length > 0 && parts.push(buildOmittedFooter(indexes.size, result.items.length, maxChars, omittedIds)), places && parts.push(places), parts.join(`

`);
  };
  for (let i = 0; i < blocks.length; i++) {
    let next = new Set(kept).add(i);
    if (render(next).length <= maxChars)
      kept = next;
    else if (i === 0)
      break;
  }
  if (kept.size === 0) {
    let omittedIds = result.items.slice(1).map((item) => item.symbolId), footer = omittedIds.length > 0 ? buildOmittedFooter(1, result.items.length, maxChars, omittedIds) : "", overhead = header.length + 2 + (footer ? footer.length + 2 : 0) + 24, available = Math.max(120, maxChars - overhead), clippedFirst = blocks[0].length > available ? `${blocks[0].slice(0, available).trimEnd()}
// ... (use expand_symbols)` : blocks[0];
    return footer ? [header, clippedFirst, footer].join(`

`) : [header, clippedFirst].join(`

`);
  }
  return render(kept);
}
export {
  capFormattedPacket,
  defaultMaxChars
};
