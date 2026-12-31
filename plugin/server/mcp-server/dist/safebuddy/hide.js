// packages/mcp-server/dist/safebuddy/hide.js
import { columnWords, hideCards } from "./data/kinds.js";
var random = "(?=[\\w-]*\\d)(?=[\\w-]*[A-Z])", KEYS = [
  { kind: "an AWS key", form: /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g },
  { kind: "a GitHub token", form: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,})\b/g },
  { kind: "a GitLab token", form: /\bglpat-[\w-]{20,}/g },
  { kind: "a live Stripe key", form: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g },
  { kind: "a Stripe test key", form: /\b[sr]k_test_[A-Za-z0-9]{16,}\b/g, sure: !1 },
  { kind: "a signing secret for webhooks", form: /\bwhsec_[A-Za-z0-9+/=]{24,}/g },
  { kind: "a Slack token", form: /\bxox[abprs]-[A-Za-z0-9-]{20,}/g },
  { kind: "a Slack webhook address", form: /\bhooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{20,}/g },
  { kind: "a Discord webhook address", form: /\bdiscord(?:app)?\.com\/api\/webhooks\/\d{15,}\/[\w-]{50,}/g },
  { kind: "a Telegram bot token", form: /\b\d{8,10}:AA[\w-]{33}(?![\w-])/g },
  { kind: "an Anthropic key", form: /\bsk-ant-[\w-]{40,}/g },
  // Long names of CSS classes begin like that too, but hold no digits and capitals.
  { kind: "an OpenAI key", form: new RegExp(`\\bsk-(?!ant-)${random}(?:proj-)?[A-Za-z0-9_-]{40,}`, "g") },
  { kind: "a Hugging Face token", form: /\bhf_[A-Za-z0-9]{30,}\b/g },
  { kind: "a Groq key", form: /\bgsk_[A-Za-z0-9]{40,}\b/g },
  { kind: "a Google login secret", form: /\bGOCSPX-[\w-]{20,}/g },
  { kind: "a Shopify token", form: /\bshp(?:at|ca|pa|ss)_[a-fA-F0-9]{32}\b/g },
  { kind: "a Supabase secret key", form: /\bsb_secret_[\w-]{20,}/g },
  { kind: "a DigitalOcean token", form: /\bdo[opr]_v1_[a-f0-9]{64}\b/g },
  { kind: "a SendGrid key", form: /\bSG\.[\w-]{22}\.[\w-]{43}\b/g },
  { kind: "an npm token", form: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { kind: "a private key", form: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY(?: BLOCK)?-----[\\nr\s]+[A-Za-z0-9+/=]{40,}/g },
  // The number of a live Razorpay key is public in the browser; its secret has no form of its own.
  { kind: "the public part of a live Razorpay key", form: /\brzp_live_[A-Za-z0-9]{14}\b/g, sure: !1 },
  // Often public on purpose, for maps and Firebase, and then limited to one website.
  { kind: "a Google API key", form: /\bAIza[\w-]{35}/g, sure: !1 }
], DATABASE = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/'"`]*:([^\s@/'"`]{4,})@([\w.-]+)/g, JWT = /\beyJ[\w-]{8,}\.([\w-]{4,})\.[\w-]*/g;
function insideJwt(body) {
  try {
    let v = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    return typeof v == "object" && v !== null && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
var HASH = /\$2[abxy]?\$\d\d\$[./A-Za-z0-9]{40,53}|\$argon2(?:id|i|d)\$[^\s"'<>]{20,}|\$(?:1|5|6|y|7|scrypt|pbkdf2[\w-]*)\$[^\s"'<>]{20,}|\b(?:pbkdf2(?:_sha\d+|:sha\d+)|scrypt|bcrypt(?:_sha256)?|argon2)[$:][^\s"'<>]{20,}/g, PRIVATE_WORDS = /(?:^|_)(?:pass|pwd|passwd|passwords?|passphrase|passcode|secrets?|tokens?|hash|hashed|salt|digest|otp|totp|pin|mfa|cvv2?|cvc2?|ssn|iban|pan|aadha+r|passport|dob|birth(?:day|date)|phones?|mobile|cookies?|authorization|credentials?|sid|jwt|csrf|csrftoken|signature)(?:_|$)|(?:api|private|access|secret|auth|signing|encryption|license|service_role)_?key|sess(?:ion)?_?id|connect_sid|verification_code|security_code|reset_code|card_?(?:no|num|number)|account_?(?:no|num|number)|bank_account|tax_id|national_id|social_sec|date_of_birth|(?:password|passwd|secret|token)$/, isPrivateName = (name) => PRIVATE_WORDS.test(columnWords(name).replace(/\./g, "_")), NAME = /([A-Za-z_][\w.-]{0,60})(\\*["'])?\s*(?:=>|[:=])\s*/g, VALUE = /\[[^\]]*\]?|(\\+)"[\s\S]*?(?:\1"|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|(?:Bearer|Basic|Token|Digest)\s+[^\s"'<>]+|[^\s,;&}\]<>"'\\]+/iy, HARMLESS = /^(?:null|undefined|true|false|none|""|''|\[\]?|\{|<hidden[^>]*>?)$/i, INPUT = /<input\b[^>]*>/gi;
function hideInputs(tag) {
  let name = /\b(?:name|id)=["']?([\w.-]+)/i.exec(tag)?.[1] ?? "";
  return isPrivateName(name) || /\btype=["']?password/i.test(tag) ? tag.replace(/(\bvalue=)(?:"[^"]*"?|'[^']*'?|[^\s>]+)/i, '$1"<hidden>"') : tag;
}
function hideKeys(text, known = []) {
  let out = text;
  for (let value of [...known].filter((v) => v.length >= 6).sort((a, b) => b.length - a.length))
    for (let form of /* @__PURE__ */ new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]))
      out = out.replaceAll(form, "<hidden key>");
  for (let { form } of KEYS)
    out = out.replace(form, "<hidden key>");
  return out.replace(DATABASE, (all, password) => all.replace(password, () => "<hidden>"));
}
var PERSONS_FOLDER = /((?:\b[A-Za-z]:(?:\\+|\/)Users|\/(?:home|Users))(?:\\+|\/))[^\\/\s"'<>:]+/g;
function hideNamed(text) {
  let out = "", done = 0;
  NAME.lastIndex = 0;
  for (let m = NAME.exec(text); m; m = NAME.exec(text)) {
    if (!isPrivateName(m[1]))
      continue;
    VALUE.lastIndex = NAME.lastIndex;
    let value = VALUE.exec(text)?.[0];
    if (!value || HARMLESS.test(value))
      continue;
    let mark = /^(\\*["'])/.exec(value)?.[1] ?? (m[2] ? '"' : "");
    out += `${text.slice(done, NAME.lastIndex)}${mark}<hidden>${mark}`, done = NAME.lastIndex = NAME.lastIndex + value.length;
  }
  return out + text.slice(done);
}
function hideValues(text, known = []) {
  let shapes = hideCards(hideKeys(text, known)).replace(HASH, "<hidden>").replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "<token>").replace(INPUT, hideInputs);
  return hideNamed(shapes).replace(/[\w.+-]{1,64}@([\w-]+\.)+\w+/g, "<email>").replace(/(?<![\w.])\+\d[\d ()-]{8,16}\d\b/g, "<phone>").replace(/\b[0-9a-f]{24,}\b/gi, "<hidden>").replace(PERSONS_FOLDER, "$1<name>").replace(/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}/g, "<hidden>");
}
var LOOKED_AT = 2e4;
function hidePrivate(text, max = 300) {
  let hidden = hideValues(text.slice(0, LOOKED_AT)).replace(/\s+/g, " ");
  return hidden.length > max ? `${hidden.slice(0, max)}...` : hidden;
}
function hideRequest(request) {
  let at = request.search(/ [[{]/), [head, body] = at < 0 ? [request, ""] : [request.slice(0, at), request.slice(at)];
  return head.replace(/([?&])([\w.-]+)=([^&\s]+)/g, (all, mark, name) => isPrivateName(name) ? `${mark}${name}=<hidden>` : all) + (body && hidePrivate(body, 600));
}
export {
  DATABASE,
  HASH,
  JWT,
  KEYS,
  hideKeys,
  hidePrivate,
  hideRequest,
  hideValues,
  insideJwt,
  isPrivateName
};
