/** What an app's answers give away, and that SafeBuddy itself gives nothing away. All values are made up. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { proofOf } from "./checks/check.js";
import { clean } from "./check.js";
import type { Answer } from "./client.js";
import { keysIn } from "./code/keys.js";
import type { SafeConfig } from "./config.js";
import { hidePrivate, hideRequest, hideValues } from "./hide.js";
import { detailsIn, leaksIn, secretsOf } from "./shown.js";

const S = "Zq8vK2mP9xLw4TnB";
const BCRYPT = `$2b$10$${"N9qo8uLOickgx2ZMRZoMye".padEnd(53, "Ij7")}`;
const jwt = (body: object) => ["eyJhbGciOiJIUzI1NiJ9", Buffer.from(JSON.stringify(body)).toString("base64url"), "c2lnbmF0dXJl"].join(".");
const json = (body: unknown, status = 200): Answer => ({ status, type: "application/json", text: JSON.stringify(body), json: body, headers: {} });
const page = (text: string, status = 200): Answer => ({ status, type: "text/html", text, headers: {} });

test("no private value gets into a report, however the app writes it", () => {
  const texts = [
    `{"passwordHash":"${BCRYPT}"}`, `{"accessToken":"${S}"}`, `{"client_secret":"${S}"}`, `{"user":{"apiKey":"${S}","tokens":["${S}","${S}"]}}`,
    `{"password":"ab\\"${S}"}`, `{"password":"${S}`, JSON.stringify({ log: `{"password":"${S}"}` }), JSON.stringify(JSON.stringify({ a: JSON.stringify({ secret: S }) })),
    `password=${S}&x=1`, `Authorization: Bearer ${S}`, `sessionid=${S}; Path=/`, `connect.sid=${S}`, `API_KEY='${S}'`, `{'password': '${S}'}`,
    `<input type="hidden" name="api_key" value="${S}">`, `<input value='${S}' type=password>`, `mysql://app:${S}@db.example.org/x`, jwt({ password: S }), `x ${S}${S}a y`,
  ];
  for (const t of texts) for (const shown of [hidePrivate(t), hideValues(t)]) assert.ok(!shown.includes(S) && !shown.includes(BCRYPT.slice(8, 30)), `${t}\n-> ${shown}`);
  for (const [t, value] of [['{"otp":482913}', "482913"], ['{"phoneNumber":"98765 43210"}', "98765"], ['{"aadhaar":"2345 6789 0123"}', "6789"], ['{"cvv":"737"}', "737"], [JSON.stringify({ e: "open C:\\Users\\asha.k\\shop\\a.txt" }), "asha"], ["at /home/asha/shop/a.js:1:2", "asha"], ["call +91 98765 43210", "98765"]]) assert.ok(!hidePrivate(t).includes(value), t);
});

test("what helps to understand a report stays readable", () => {
  for (const t of ['{"id":7,"name":"Desk Lamp","price_cents":1900,"note":"gift for a friend"}', '{"error":"please log in"}', '{"spin":"left","compass":"north","password":null}', '{"created_at":"2026-01-05T10:00:00Z","total":12345678}']) assert.equal(hidePrivate(t), t);
  assert.equal(hideRequest(`POST /orders/65a1b2c3d4e5f6a7b8c9d0e1 {"note":"hi","password":"${S}"}`), 'POST /orders/65a1b2c3d4e5f6a7b8c9d0e1 {"note":"hi","password":"<hidden>"}');
  assert.equal(hideRequest(`GET /reset?token=${S}&page=2`), "GET /reset?token=<hidden>&page=2");
  assert.ok(!JSON.stringify(proofOf("b", `POST /x {"password":"${S}"}`, json({ token: S }))).includes(S));
});

test("the last gate takes out every secret of the settings, wherever a check wrote it", () => {
  const cfg = { users: { a: { name: "asha", password: S } }, webhooks: [], env: { DATA_KEY: "made up/for the copy" }, database: { kind: "url", variable: "DATABASE_URL", url: "postgres://app:t%40st-pw-7@localhost/shop_test" } } as unknown as SafeConfig;
  const text = `a ${S} b made up/for the copy c t@st-pw-7 d ${encodeURIComponent("made up/for the copy")}`;
  const report = clean(cfg, { schemaVersion: "1", kind: "proof", runId: "x", createdAt: "", commit: "", access: [], notCovered: [], notes: [text], findings: [{ id: "1", check: "c", asvs: "", page: "GET /", result: "SAFE", cause: "c:x", reason: text, proof: { as: "nobody", request: text, status: 200, answer: text } }], proof: { ref: "r", cause: "c:x", verdict: "CLOSED", reasons: [text], tests: "" } });
  assert.doesNotMatch(JSON.stringify(report), /Zq8vK|made up|t@st-pw|made%20up/);
});

test("a test password that is an ordinary word proves nothing", () => {
  const cfg = { users: { a: { name: "asha", password: "password" }, b: { name: "bilal123", password: "bilal123" } }, webhooks: [], env: { MODE: "test-mode-1", STRIPE_PUBLIC_KEY: "pk_test_1234567" }, database: { kind: "memory" } } as unknown as SafeConfig;
  assert.deepEqual(secretsOf(cfg), []);
});

test("answers that show passwords, keys and card data are found", () => {
  const found = (a: Answer, everybody = false, known: Array<[string, string]> = []) => leaksIn(a, { everybody, known }).map((l) => `${l.sure ? "sure" : "ask"} ${l.what}${l.field ? ` @${l.field}` : ""}`);
  assert.deepEqual(found(json([{ id: 1, passwordHash: BCRYPT }])), ["sure a stored password @passwordHash"]);
  assert.deepEqual(found(json({ user: { password: `${"ab12".repeat(8)}:${"cd34".repeat(16)}` } })), ["sure a stored password @password"]);
  assert.deepEqual(found(json({ x: "pbkdf2_sha256$600000$saltsalt$abcdefghijklmnopqrstuvwxyz0123456789=" })), ["sure a stored password @x"]);
  assert.deepEqual(found(json({ pw: S }), false, [["the password of a test user", S]]), ["sure the password of a test user @pw"]);
  assert.deepEqual(found(json({ config: { mail: `ghp_${"b4Tz8KwQ1nRx".repeat(3)}` } })), ["sure a GitHub token @mail"]);
  assert.deepEqual(found(json({ card: { number: "4242 4242 4242 4242", cvv: "737" } }), true), ["sure card numbers @number", "sure security codes of cards @cvv"]);
  assert.deepEqual(found(json({ cardNumber: "4242424242424242" })), ["ask card numbers @cardNumber"], "people may see their own card, but should they?");
  assert.deepEqual(found(json({ ok: true, resetToken: "a81f22c9" }), true), ["sure a value that only the server should know @resetToken"]);
  assert.deepEqual(found(json({ token: jwt({ sub: 1, password: BCRYPT }) })), ["sure a stored password, inside the login token, which its owner can read, @password"]);
  assert.deepEqual(found(page(`<script>window.user = { name: "asha", passwordHash: "${BCRYPT}" }</script>`)), ["sure a stored password @passwordHash"]);
});

test("words that only sound private are no alarm", () => {
  const fine = [
    json({ password: "is required", password_changed_at: "2026-01-05", has_password: true, passwordPolicy: "At-least-8-characters", password_hint: "first-pet-name" }),
    json({ password: "********", card_number: "**** 4242", cardNumber: "1234567890123456", secret: null }),
    json({ token: jwt({ sub: 1, role: "user", exp: 1 }), access_token: S, csrfToken: S, id: "65a1b2c3d4e5f6a7b8c9d0e1", image: "ab12".repeat(16) }),
    json({ client_secret: "pi_3Nabc_secret_4Xyz" }),
    json({ order: 4242424242424242, account: "savings", pan: "wok" }),
    page('<form><label>Password: </label><input type="password" name="password"></form><p>Never tell anybody your password.</p>'),
    page(`<p class="sk-loading-indicator-with-a-very-long-class-name-here">hi</p>`),
  ];
  for (const a of fine) for (const everybody of [true, false]) assert.deepEqual(leaksIn(a, { everybody }), [], a.text);
});

test("an error message may not show code, folders or the database", () => {
  const dir = "C:\\Temp\\copy-1\\shop";
  const what = (a: Answer) => detailsIn(a, dir);
  assert.deepEqual(what(json({ error: "SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email" }, 500)), { what: "the database's own error", sure: true });
  assert.deepEqual(what(json({ error: "ENOENT: no such file, open 'C:\\Temp\\copy-1\\shop\\a.txt'" }, 404)), { what: "the folder it runs in", sure: true });
  assert.equal(what(json({ stack: "Error: x\n    at login (/srv/app/auth.js:12:5)" }, 500))?.sure, true);
  assert.equal(what(page("<pre>Error: x<br> &nbsp; &nbsp;at login (/srv/app/auth.js:12:5)</pre>", 500))?.sure, false, "the framework's page may be there only while the app is developed");
  // The words DEBUG = True stand at the end of Django's long page, and may be cut off.
  assert.equal(what(page("<th>Django Version:</th><td>4.2</td> Traceback (most recent call last): ...", 500))?.sure, false);
  assert.equal(what(json({ error: "no such order" }, 404)), null);
  assert.equal(what(json({ error: "please look at /help/errors" }, 400)), null);
  assert.equal(what(page("<pre>at login (/srv/app/auth.js:12:5)</pre>")), null, "an article may show code");
});

test("keys of more services, and passwords that people think of", () => {
  const sure = { "Hugging Face": `hf_${"aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE3f"}`, Groq: `gsk_${"aB3dE5gH7jK9mN1pQ3sT".repeat(3)}`, Google: `GOCSPX-${"a1B2c3D4e5F6g7H8i9J0k1L2m3N4"}`, Shopify: `shpat_${"a1b2c3d4e5f60718293a4b5c6d7e8f90"}`, Supabase: `sb_secret_${"aB3dE5gH7jK9mN1pQ3sT5v"}`, service: jwt({ role: "service_role", iss: "supabase" }) };
  for (const [name, key] of Object.entries(sure)) assert.deepEqual(keysIn("pay.js", `const k = "${key}";`).filter((k) => k.sure).length, 1, name);
  assert.equal(keysIn("pay.js", `const k = "${jwt({ role: "anon" })}";`).filter((k) => k.sure).length, 0, "the public Supabase key belongs in the browser");
  assert.deepEqual(keysIn("db.js", 'const password = "Admin@7x42";').map((k) => k.sure), [false]);
  assert.deepEqual(keysIn("ui.js", 'const passwordField = "user-password"; const pwd = "password";'), []);
});

test("a long text without a break does not hold up a check", () => {
  const started = Date.now();
  for (const piece of ["a", "a-", "a.", "ab12", 'x:"', "password:\\\\", "&nbsp; ", "password=[", "at ", "1 "]) {
    const text = piece.repeat(100_000 / piece.length);
    hideValues(text);
    leaksIn(page(text), { everybody: true });
    detailsIn(page(text, 500), "/srv/app");
  }
  assert.ok(Date.now() - started < 8000, `${Date.now() - started} ms`);
});
