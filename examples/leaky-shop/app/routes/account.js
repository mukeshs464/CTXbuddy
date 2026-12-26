const express = require('express');
const { all, one, run } = require('../db');
const { requireLogin } = require('../auth');

const router = express.Router();

router.get('/profile', requireLogin, (req, res) => {
  res.json(one('SELECT id, name, email, phone, role FROM users WHERE id = ?', req.user.id));
});

router.patch('/profile', requireLogin, (req, res) => {
  for (const field of ['email', 'phone', 'role']) {
    if (typeof req.body?.[field] === 'string') run(`UPDATE users SET ${field} = ? WHERE id = ?`, req.body[field], req.user.id);
  }
  res.json(one('SELECT id, name, email, phone, role FROM users WHERE id = ?', req.user.id));
});

router.get('/invoices', requireLogin, (req, res) => {
  res.json(all('SELECT * FROM invoices WHERE user_id = ?', req.user.id));
});

router.get('/invoices/:id', requireLogin, (req, res) => {
  const invoice = one('SELECT * FROM invoices WHERE id = ? AND user_id = ?', Number(req.params.id), req.user.id);
  if (!invoice) return res.status(404).json({ error: 'no such invoice' });
  res.json(invoice);
});

router.get('/addresses', requireLogin, (req, res) => {
  res.json(all('SELECT * FROM addresses WHERE user_id = ?', req.user.id));
});

router.put('/addresses/:id', requireLogin, (req, res) => {
  const { street, city } = req.body ?? {};
  if (typeof street !== 'string' || typeof city !== 'string') return res.status(400).json({ error: 'street and city are needed' });
  const { changes } = run('UPDATE addresses SET street = ?, city = ? WHERE id = ?', street, city, Number(req.params.id));
  if (!changes) return res.status(404).json({ error: 'no such address' });
  res.json(one('SELECT * FROM addresses WHERE id = ?', Number(req.params.id)));
});

router.get('/wishlists', requireLogin, (req, res) => {
  res.json(all('SELECT * FROM wishlists WHERE user_id = ?', req.user.id));
});

// Public on purpose: a shared list is meant to be sent to friends.
router.get('/wishlists/:id', (req, res) => {
  const list = one('SELECT id, title FROM wishlists WHERE id = ? AND shared = 1', Number(req.params.id));
  if (!list) return res.status(404).json({ error: 'no such list' });
  res.json(list);
});

module.exports = router;
