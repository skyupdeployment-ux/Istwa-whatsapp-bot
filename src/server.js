const express = require('express');
const crypto = require('crypto');
const path = require('path');
const config = require('./config');
const { pool } = require('./db');
const bot = require('./bot');
const payments = require('./payments');
const whatsapp = require('./whatsapp');

const app = express();
app.use(express.json({ limit: '200kb', verify: (req, _res, buf) => { req.raw = buf; } }));
app.use(express.urlencoded({ extended: false }));
const wrap = fn => (req, res, next) => fn(req, res).catch(next);

// ---------- WhatsApp webhook ----------
app.get('/webhooks/whatsapp', (req, res) => {
  if (config.WA_VERIFY_TOKEN && req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.WA_VERIFY_TOKEN)
    return res.type('text').send(String(req.query['hub.challenge']));
  res.sendStatus(403);
});

app.post('/webhooks/whatsapp', wrap(async (req, res) => {
  if (config.WA_MODE !== 'live' || config.WA_PROVIDER !== 'meta') return res.sendStatus(404);
  const sig = String(req.get('x-hub-signature-256') || '').replace('sha256=', '');
  if (!payments.validSignature(req.raw, config.WA_APP_SECRET, sig)) return res.sendStatus(401);
  for (const entry of req.body.entry || [])
    for (const change of entry.changes || []) {
      if (change.value?.metadata?.phone_number_id !== config.WA_PHONE_NUMBER_ID) continue;
      for (const m of change.value.messages || []) {
        const text = m.text?.body ?? m.button?.text ?? '';
        await bot.handleMessage({ id: m.id, phone: m.from, text });
      }
    }
  res.sendStatus(200);
}));

// MSG91 "Webhook (New)", event: On Inbound Request Received
app.post('/webhooks/msg91', wrap(async (req, res) => {
  if (config.WA_MODE !== 'live' || config.WA_PROVIDER !== 'msg91') return res.sendStatus(404);
  const given = Buffer.from(String(req.get('x-webhook-secret') || ''));
  const secret = Buffer.from(config.MSG91_WEBHOOK_SECRET);
  if (given.length !== secret.length || !crypto.timingSafeEqual(given, secret)) return res.sendStatus(401);
  const b = req.body || {};
  const inbound = ['0', 'inbound'].includes(String(b.direction).toLowerCase());
  const phone = String(b.customerNumber || '').replace(/\D/g, '');
  const id = b.uuid || b.requestId;
  if (!inbound || String(b.integratedNumber) !== config.MSG91_NUMBER || !phone || !id) {
    console.log('Ignored MSG91 event. direction:', b.direction, 'fields:', Object.keys(b).join(','));
    return res.sendStatus(200);
  }
  const text = typeof b.text === 'string' && !b.text.startsWith('{{') ? b.text : '';
  await bot.handleMessage({ id: String(id), phone, text });
  res.sendStatus(200);
}));

// ---------- Payment webhook ----------
app.post('/webhooks/payment', wrap(async (req, res) => {
  if (config.PAYMENT_MODE !== 'live') return res.sendStatus(404);
  if (!payments.validSignature(req.raw, config.RAZORPAY_WEBHOOK_SECRET, req.get('x-razorpay-signature')))
    return res.sendStatus(401);
  if (req.body.event === 'payment_link.paid') {
    const link = req.body.payload.payment_link.entity;
    await bot.markPaid(link.id, req.body.payload.payment.entity.id, link.amount_paid);
  }
  res.sendStatus(200);
}));

// ---------- Test mode only ----------
if (config.WA_MODE === 'mock') {
  app.post('/dev/message', wrap(async (req, res) => {
    const phone = '910000000000';
    const start = whatsapp.outbox.length;
    await bot.handleMessage({ id: crypto.randomUUID(), phone, text: String(req.body.text || '') });
    res.json({ replies: whatsapp.outbox.slice(start).map(m => m.body) });
  }));
  app.get('/dev/outbox', (_req, res) => res.json(whatsapp.outbox.map(m => m.body)));
  app.get('/', (_req, res) => res.sendFile(path.join(__dirname, '../public/test-chat.html')));
}
if (config.PAYMENT_MODE === 'mock') {
  app.get('/mock-pay/:id', (_req, res) => res.send(
    '<h2>TEST payment - no money is taken</h2><form method="post"><button>Pay now (test)</button></form>'));
  app.post('/mock-pay/:id', wrap(async (req, res) => {
    await bot.markPaid(req.params.id, 'testpay_' + req.params.id, null);
    res.send('<h2>Test payment done. Go back to the chat.</h2>');
  }));
}

// ---------- Admin ----------
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, '../public/admin.html')));

function admin(req, res, next) {
  const key = config.ADMIN_KEY || '';
  const given = Buffer.from(String(req.get('x-admin-key') || ''));
  if (key.length >= 16 && given.length === Buffer.byteLength(key) && crypto.timingSafeEqual(given, Buffer.from(key)))
    return next();
  res.status(401).json({ error: 'Wrong admin key' });
}

app.get('/api/orders', admin, wrap(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT o.id, c.phone, o.address, o.total_paise, o.status, o.created_at, string_agg(p.name, ', ') AS sarees
     FROM orders o JOIN customers c ON c.id=o.customer_id
     JOIN order_items i ON i.order_id=o.id JOIN products p ON p.id=i.product_id
     GROUP BY o.id, c.phone ORDER BY o.id DESC LIMIT 200`);
  res.json(rows);
}));

app.patch('/api/orders/:id', admin, wrap(async (req, res) => {
  const { status } = req.body;
  if (!['SHIPPED', 'CANCELLED'].includes(status)) return res.status(400).json({ error: 'Bad status' });
  const from = status === 'SHIPPED' ? ['PAID'] : ['AWAITING_PAYMENT', 'PAID_NO_STOCK'];
  const { rows } = await pool.query(
    `UPDATE orders o SET status=$1 FROM customers c
     WHERE o.id=$2 AND c.id=o.customer_id AND o.status = ANY($3) RETURNING o.id, c.id AS cid, c.phone`,
    [status, parseInt(req.params.id, 10) || 0, from]);
  if (!rows.length) return res.status(409).json({ error: 'Order cannot change to ' + status });
  let notified = true;
  if (status === 'SHIPPED')
    // Fails if the customer last wrote more than 24 hours ago (needs an approved template)
    await whatsapp.send(rows[0].cid, rows[0].phone, `Your order IS${rows[0].id} has been shipped.`)
      .catch(e => { notified = false; console.error(e.message); });
  res.json({ ok: true, notified });
}));

app.get('/api/products', admin, wrap(async (_req, res) =>
  res.json((await pool.query('SELECT * FROM products ORDER BY id DESC')).rows)));

app.post('/api/products', admin, wrap(async (req, res) => {
  const { name, price, stock, image_url } = req.body;
  if (!name || !(Number(price) > 0) || !(Number(stock) >= 0))
    return res.status(400).json({ error: 'name, price and stock are needed' });
  const { rows } = await pool.query(
    'INSERT INTO products (name, price_paise, stock, image_url) VALUES ($1,$2,$3,$4) RETURNING *',
    [name, Math.round(price * 100), Math.floor(stock), image_url || null]);
  res.status(201).json(rows[0]);
}));

app.use((err, _req, res, _next) => {
  console.error(err.message);
  res.status(500).json({ error: 'Server error' });
});

module.exports = app;
if (require.main === module)
  app.listen(config.PORT || 3000, err => {
    if (err) {
      console.error(err.code === 'EADDRINUSE' ? 'Port is busy: the bot is already running in another terminal.' : err.message);
      process.exit(1);
    }
    console.log('Istwa bot running on port ' + (config.PORT || 3000));
  });
