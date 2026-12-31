// packages/mcp-server/dist/safebuddy/data/kinds.js
var digits = (v) => v.replace(/[ -]/g, "");
function luhn(n) {
  let sum = 0;
  for (let i = 0; i < n.length; i++) {
    let d = Number(n[n.length - 1 - i]) * (i % 2 === 1 ? 2 : 1);
    sum += d > 9 ? d - 9 : d;
  }
  return sum % 10 === 0;
}
var isCard = (v) => {
  let n = digits(v);
  return /^(?:4\d{12}(?:\d{3}){0,2}|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|6(?:0|4[4-9]|5|52)\d{13,14}|(?:81|82)\d{14})$/.test(n) && luhn(n);
}, hideCards = (text) => text.replace(/\b(?:\d{13,19}|\d{4}([ -])\d{4}\1\d{4}\1\d{1,7}|\d{4}([ -])\d{6}\2\d{5})\b/g, (n) => isCard(n) ? "<card number>" : n), isIban = (v) => {
  let n = v.replace(/ /g, "").toUpperCase();
  return /^[A-Z]{2}\d{2}[A-Z\d]{11,30}$/.test(n) ? [...(n.slice(4) + n.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55))].reduce((rest, d) => (rest * 10 + Number(d)) % 97, 0) === 1 : !1;
}, KINDS = [
  { what: "card numbers", severity: "high", column: /card|(?:^|_)(?:pan|cc)(?:_|$)|payment/, value: isCard },
  { what: "security codes of cards", severity: "high", column: /(?:^|_)(?:cvv2?|cvc2?|security_code|card_code)(?:_|$)/, value: (v) => /^\d{3,4}$/.test(v) },
  { what: "bank account numbers (IBAN)", severity: "high", alone: !0, column: /./, value: isIban },
  { what: "bank account numbers", severity: "high", column: /(?:bank|account)_?(?:account)?_?(?:no|num|number)$|bank_account/, value: (v) => /^\d{8,18}$/.test(digits(v)) },
  { what: "social security or tax numbers", severity: "high", column: /ssn|social_sec|tax_id|national_id|itin/, value: (v) => /^\d{3}-?\d{2}-?\d{4}$/.test(v) },
  { what: "Aadhaar numbers", severity: "high", column: /aadha+r|uidai|national_id/, value: (v) => /^\d{12}$/.test(digits(v)) },
  { what: "PAN tax numbers", severity: "high", column: /(?:^|_)pan(?:_|$)|tax_id/, value: (v) => /^[A-Z]{5}\d{4}[A-Z]$/i.test(v) },
  { what: "passport numbers", severity: "high", column: /passport/, value: (v) => /^[A-Z]{0,2}\d{6,9}$/i.test(v) }
], columnWords = (name) => name.replace(/([a-z\d])([A-Z])/g, "$1_$2").replace(/[- ]/g, "_").toLowerCase(), namesPrivate = (table, column) => /card_?(?:no|num|number)|(?:^|_)(?:pan|cvv2?|cvc2?|ssn|iban)(?:_|$)|passport|aadha+r|national_id|tax_id|bank_account|account_?(?:no|num|number)/.test(columnWords(column)) || /card/.test(columnWords(table)) && /^(?:number|no|num)$/.test(columnWords(column)), printable = (s) => /^[\x20-\x7e]{4,}$/.test(s);
function readable(v) {
  let out = [{ text: v.trim(), how: "as plain text" }], t = v.trim();
  if (/^[A-Za-z\d+/_-]{12,}={0,2}$/.test(t)) {
    let text = Buffer.from(t, "base64").toString("latin1");
    printable(text) && out.push({ text, how: "in base64, which everybody can turn back" });
  }
  if (/^(?:[\da-f]{2}){6,}$/i.test(t)) {
    let text = Buffer.from(t, "hex").toString("latin1");
    printable(text) && out.push({ text, how: "in hex, which everybody can turn back" });
  }
  return out;
}
function disguises(v) {
  let n = digits(v);
  return [v, ...n !== v && n.length >= 8 ? [n] : []].flatMap((p) => [p, [...p].reverse().join(""), Buffer.from(p).toString("base64").replace(/=+$/, ""), Buffer.from(p).toString("hex")]);
}
export {
  KINDS,
  columnWords,
  disguises,
  hideCards,
  isCard,
  namesPrivate,
  readable
};
