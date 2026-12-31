const crypto = require("node:crypto");

const SECRET = process.env.VISITOR_SECRET ?? "example-secret-for-development";

function sign(id) {
  const key = crypto.pbkdf2Sync(SECRET, "corner-shop-visitor", 60_000, 32, "sha256");
  return crypto.createHmac("sha256", key).update(id).digest("base64url");
}

function visitorOf(cookies) {
  const value = /(?:^|;\s*)visitor=([^;]+)/.exec(cookies ?? "")?.[1];
  if (!value) return null;
  const [id, signature = ""] = value.split(".");
  const expected = Buffer.from(sign(id));
  const given = Buffer.from(signature);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected) ? id : null;
}

/** Every visitor keeps one number, so that we can count visitors and not page views. */
async function knownVisitor(req, res) {
  if (visitorOf(req.headers.cookie)) return;
  const id = crypto.randomUUID();
  res.setHeader("set-cookie", `visitor=${id}.${sign(id)}; Path=/; HttpOnly; SameSite=Lax`);
}

module.exports = { knownVisitor };
