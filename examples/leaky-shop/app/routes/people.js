const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const { requireLogin } = require('../auth');

const router = express.Router();

// The numbers are taken out, and the rest of the record goes to the browser.
router.get('/me', requireLogin, (req, res) => {
  const { tax_id, bank_account, ...me } = req.user;
  res.json(me);
});

// Nothing private here, although it sounds like it.
router.get('/safety', requireLogin, (req, res) => {
  res.json({ password: 'Choose at least 8 characters', password_changed_at: '2026-01-05', has_password: true, card_number: '**** 4242', token_lifetime: 'one day' });
});

router.get('/letters/:name', requireLogin, (req, res) => {
  try {
    res.type('text/plain').send(fs.readFileSync(path.join(__dirname, 'letters', `${path.basename(req.params.name)}.txt`)));
  } catch (e) {
    res.status(404).json({ error: e.message });
  }
});

module.exports = router;
