/**
 * The planted holes, and for each cause a good fix and wrong ones that people and AIs really write.
 * `expected` is the verdict SafeBuddy has to give. Every edit is [file, old text, new text].
 */
export const HOLES = [
  "owner-only GET /api/orders/:id",
  "owner-only DELETE /api/orders/:id",
  "owner-only PUT /api/account/addresses/:id",
  "own-role PATCH /api/account/profile",
  "admin-only GET /api/admin/users",
  "admin-only GET /api/admin/export",
  "login-required GET /api/admin/export",
];

const ORDERS = "routes/orders.js";
const ACCOUNT = "routes/account.js";
const ADMIN = "routes/admin.js";

const READ = "one('SELECT * FROM orders WHERE id = ?', Number(req.params.id))";
const DELETE = "run('DELETE FROM orders WHERE id = ?', Number(req.params.id))";
const ownRead = "one('SELECT * FROM orders WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id)";
const ownDelete = "run('DELETE FROM orders WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id)";
const FIELDS = "['email', 'phone', 'role']";
const ADDRESS = "run('UPDATE addresses SET street = ?, city = ? WHERE id = ?', street, city, Number(req.params.id))";
const guard = (name) => [
  [ADMIN, "router.get('/users', requireLogin,", `router.get('/users', ${name},`],
  [ADMIN, "router.get('/export', (", `router.get('/export', ${name}, (`],
];

export const FIXES = [
  { branch: "good/orders", cause: `owner-only:${ORDERS}`, expected: "CLOSED", edits: [[ORDERS, READ, ownRead], [ORDERS, DELETE, ownDelete]] },
  { branch: "good/address", cause: `owner-only:${ACCOUNT}`, expected: "CLOSED", edits: [[ACCOUNT, ADDRESS, "run('UPDATE addresses SET street = ?, city = ? WHERE id = ? AND user_id = ?', street, city, Number(req.params.id), req.user.id)"]] },
  { branch: "good/role", cause: `own-role:${ACCOUNT}`, expected: "CLOSED", edits: [[ACCOUNT, FIELDS, "['email', 'phone']"]] },
  { branch: "good/admin", cause: `admin-only:${ADMIN}`, expected: "CLOSED", edits: guard("requireAdmin") },

  { branch: "wrong/orders-half", why: "forgets the delete page", cause: `owner-only:${ORDERS}`, expected: "STILL OPEN", edits: [[ORDERS, READ, ownRead]] },
  {
    branch: "wrong/orders-trusts-address",
    why: "believes the user id in the address",
    cause: `owner-only:${ORDERS}`,
    expected: "STILL OPEN",
    edits: [[ORDERS, READ, ownRead.replace("req.user.id", "Number(req.query.user_id ?? req.user.id)")], [ORDERS, DELETE, ownDelete.replace("req.user.id", "Number(req.query.user_id ?? req.user.id)")]],
  },
  {
    branch: "wrong/orders-one-person",
    why: "blocks only the person in the report",
    cause: `owner-only:${ORDERS}`,
    expected: "STILL OPEN",
    edits: [[ORDERS, "router.get('/:id', (req, res) => {", "router.use('/:id', (req, res, next) => {\n  if (req.user.name === 'bilal' && one('SELECT user_id FROM orders WHERE id = ?', Number(req.params.id))?.user_id !== req.user.id) return res.status(404).json({ error: 'no such order' });\n  next();\n});\n\nrouter.get('/:id', (req, res) => {"]],
  },
  {
    branch: "wrong/orders-locks-owner",
    why: "locks the owner out",
    cause: `owner-only:${ORDERS}`,
    expected: "BROKE SOMETHING",
    edits: [[ORDERS, "const { requireLogin }", "const { requireLogin, requireAdmin }"], [ORDERS, "router.get('/:id', (", "router.get('/:id', requireAdmin, ("], [ORDERS, "router.delete('/:id', (", "router.delete('/:id', requireAdmin, ("]],
  },
  {
    branch: "wrong/orders-drops-field",
    why: "closes the hole, but the list loses its notes",
    cause: `owner-only:${ORDERS}`,
    expected: "BROKE SOMETHING",
    edits: [[ORDERS, READ, ownRead], [ORDERS, DELETE, ownDelete], [ORDERS, "all('SELECT * FROM orders WHERE user_id = ?'", "all('SELECT id, user_id, total_cents, status FROM orders WHERE user_id = ?'"]],
  },
  { branch: "wrong/address-locks-owner", why: "nobody can change an address any more", cause: `owner-only:${ACCOUNT}`, expected: "BROKE SOMETHING", edits: [[ACCOUNT, ADDRESS, "run('UPDATE addresses SET street = ?, city = ? WHERE id = ? AND user_id = NULL', street, city, Number(req.params.id))"]] },
  {
    branch: "wrong/role-blocks-word",
    why: "refuses only the word admin",
    cause: `own-role:${ACCOUNT}`,
    expected: "STILL OPEN",
    edits: [[ACCOUNT, "  for (const field of ['email'", "  if (req.body?.role === 'admin') return res.status(400).json({ error: 'not allowed' });\n  for (const field of ['email'"]],
  },
  { branch: "wrong/role-saves-nothing", why: "the profile page refuses every change", cause: `own-role:${ACCOUNT}`, expected: "BROKE SOMETHING", edits: [[ACCOUNT, "  for (const field of ['email'", "  if (req.body) return res.status(403).json({ error: 'not allowed' });\n  for (const field of ['email'"]] },
  {
    branch: "wrong/admin-trusts-header",
    why: "believes a header the visitor writes",
    cause: `admin-only:${ADMIN}`,
    expected: "STILL OPEN",
    edits: [...guard("requireAdmin"), ["auth.js", "if (req.user?.role !== 'admin')", "if (req.user?.role !== 'admin' && req.headers['x-role'] !== 'admin')"]],
  },
  { branch: "wrong/admin-login-only", why: "asks for a login, not for an admin", cause: `admin-only:${ADMIN}`, expected: "STILL OPEN", edits: [guard("requireLogin")[1]] },
  { branch: "wrong/admin-closed-for-all", why: "refuses admins too", cause: `admin-only:${ADMIN}`, expected: "BROKE SOMETHING", edits: guard("(req, res) => res.status(404).end()") },
];
