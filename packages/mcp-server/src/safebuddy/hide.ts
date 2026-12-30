/** Taking private values out of everything SafeBuddy writes down, shows or hands to an AI. In doubt a value is hidden. */
import { columnWords, hideCards } from "./data/kinds.js";

const random = "(?=[\\w-]*\\d)(?=[\\w-]*[A-Z])";

/** Keys that can be told by their form alone. */
export const KEYS: Array<{ kind: string; form: RegExp; sure?: false }> = [
  { kind: "an AWS key", form: /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g },
  { kind: "a GitHub token", form: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_\w{50,})\b/g },
  { kind: "a GitLab token", form: /\bglpat-[\w-]{20,}/g },
  { kind: "a live Stripe key", form: /\b[sr]k_live_[A-Za-z0-9]{16,}\b/g },
  { kind: "a Stripe test key", form: /\b[sr]k_test_[A-Za-z0-9]{16,}\b/g, sure: false },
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
  { kind: "the public part of a live Razorpay key", form: /\brzp_live_[A-Za-z0-9]{14}\b/g, sure: false },
  // Often public on purpose, for maps and Firebase, and then limited to one website.
  { kind: "a Google API key", form: /\bAIza[\w-]{35}/g, sure: false },
];
export const DATABASE = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?):\/\/[^\s:@/'"`]*:([^\s@/'"`]{4,})@([\w.-]+)/g;

export const JWT = /\beyJ[\w-]{8,}\.([\w-]{4,})\.[\w-]*/g;

/** What a login token says; everybody who has it can read that. */
export function insideJwt(body: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(Buffer.from(body, "base64url").toString("utf-8"));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A stored password: bcrypt, argon2, scrypt, PBKDF2 and the forms of Django, Werkzeug and Linux. */
export const HASH = /\$2[abxy]?\$\d\d\$[./A-Za-z0-9]{40,53}|\$argon2(?:id|i|d)\$[^\s"'<>]{20,}|\$(?:1|5|6|y|7|scrypt|pbkdf2[\w-]*)\$[^\s"'<>]{20,}|\b(?:pbkdf2(?:_sha\d+|:sha\d+)|scrypt|bcrypt(?:_sha256)?|argon2)[$:][^\s"'<>]{20,}/g;

/** Taken by the word, so that `spin` or `compass` is no `pin` or `pass`. */
const PRIVATE_WORDS =
  /(?:^|_)(?:pass|pwd|passwd|passwords?|passphrase|passcode|secrets?|tokens?|hash|hashed|salt|digest|otp|totp|pin|mfa|cvv2?|cvc2?|ssn|iban|pan|aadha+r|passport|dob|birth(?:day|date)|phones?|mobile|cookies?|authorization|credentials?|sid|jwt|csrf|csrftoken|signature)(?:_|$)|(?:api|private|access|secret|auth|signing|encryption|license|service_role)_?key|sess(?:ion)?_?id|connect_sid|verification_code|security_code|reset_code|card_?(?:no|num|number)|account_?(?:no|num|number)|bank_account|tax_id|national_id|social_sec|date_of_birth|(?:password|passwd|secret|token)$/;
export const isPrivateName = (name: string): boolean => PRIVATE_WORDS.test(columnWords(name).replace(/\./g, "_"));

/** `name: value` as JSON, also inside a text of JSON, as a setting, a header, a cookie or in an address. */
const NAME = /([A-Za-z_][\w.-]{0,60})(\\*["'])?\s*(?:=>|[:=])\s*/g;
/** What follows such a name. It may have been cut off. */
const VALUE = /\[[^\]]*\]?|(\\+)"[\s\S]*?(?:\1"|$)|"(?:\\[\s\S]|[^"\\])*(?:"|$)|'(?:\\[\s\S]|[^'\\])*(?:'|$)|(?:Bearer|Basic|Token|Digest)\s+[^\s"'<>]+|[^\s,;&}\]<>"'\\]+/iy;
const HARMLESS = /^(?:null|undefined|true|false|none|""|''|\[\]?|\{|<hidden[^>]*>?)$/i;
const INPUT = /<input\b[^>]*>/gi;

function hideInputs(tag: string): string {
  const name = /\b(?:name|id)=["']?([\w.-]+)/i.exec(tag)?.[1] ?? "";
  return isPrivateName(name) || /\btype=["']?password/i.test(tag) ? tag.replace(/(\bvalue=)(?:"[^"]*"?|'[^']*'?|[^\s>]+)/i, '$1"<hidden>"') : tag;
}

/** Keys and passwords that can be told by their form, and those in `known`. */
export function hideKeys(text: string, known: Iterable<string> = []): string {
  let out = text;
  // The longest first: a short one can be a part of it.
  for (const value of [...known].filter((v) => v.length >= 6).sort((a, b) => b.length - a.length)) {
    for (const form of new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)])) out = out.replaceAll(form, "<hidden key>");
  }
  for (const { form } of KEYS) out = out.replace(form, "<hidden key>");
  return out.replace(DATABASE, (all, password: string) => all.replace(password, () => "<hidden>"));
}

/** A folder like `C:\\Users\\asha` tells who runs the app. */
const PERSONS_FOLDER = /((?:\b[A-Za-z]:(?:\\+|\/)Users|\/(?:home|Users))(?:\\+|\/))[^\\/\s"'<>:]+/g;

/** Only the value of a private name is skipped over: other values can hold names of their own. */
function hideNamed(text: string): string {
  let out = "";
  let done = 0;
  NAME.lastIndex = 0;
  for (let m = NAME.exec(text); m; m = NAME.exec(text)) {
    if (!isPrivateName(m[1])) continue;
    VALUE.lastIndex = NAME.lastIndex;
    const value = VALUE.exec(text)?.[0];
    if (!value || HARMLESS.test(value)) continue;
    const mark = /^(\\*["'])/.exec(value)?.[1] ?? (m[2] ? '"' : "");
    out += `${text.slice(done, NAME.lastIndex)}${mark}<hidden>${mark}`;
    done = NAME.lastIndex = NAME.lastIndex + value.length;
  }
  return out + text.slice(done);
}

/** Everything private in a text of the app, with the lines kept. */
export function hideValues(text: string, known: Iterable<string> = []): string {
  const shapes = hideCards(hideKeys(text, known)).replace(HASH, "<hidden>").replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, "<token>").replace(INPUT, hideInputs);
  return hideNamed(shapes)
    .replace(/[\w.+-]{1,64}@([\w-]+\.)+\w+/g, "<email>")
    .replace(/(?<![\w.])\+\d[\d ()-]{8,16}\d\b/g, "<phone>")
    .replace(/\b[0-9a-f]{24,}\b/gi, "<hidden>")
    .replace(PERSONS_FOLDER, "$1<name>")
    // Long random texts: keys and sessions of kinds that nobody listed.
    .replace(/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{32,}/g, "<hidden>");
}

/** Longer answers are cut before they are searched; far more than is ever shown. */
const LOOKED_AT = 20_000;

/** One short line for a report. Hidden first and cut after it, so that no half of a value stays. */
export function hidePrivate(text: string, max = 300): string {
  const hidden = hideValues(text.slice(0, LOOKED_AT)).replace(/\s+/g, " ");
  return hidden.length > max ? `${hidden.slice(0, max)}...` : hidden;
}

/** `POST /login {"password":"..."}`: the address stays as it is, except for private values after the `?`. */
export function hideRequest(request: string): string {
  const at = request.search(/ [[{]/);
  const [head, body] = at < 0 ? [request, ""] : [request.slice(0, at), request.slice(at)];
  return head.replace(/([?&])([\w.-]+)=([^&\s]+)/g, (all, mark: string, name: string) => (isPrivateName(name) ? `${mark}${name}=<hidden>` : all)) + (body && hidePrivate(body, 600));
}
