const config = require('./config');
const { tx } = require('./db');
const payments = require('./payments');
const whatsapp = require('./whatsapp');
const { syncFromWebsite } = require('./products');

const rs = paise => 'Rs ' + (paise / 100).toLocaleString('en-IN');
const isGreeting = t => /^(hi+|hello|hey|namaste)\b/i.test(t);

// Returns the new step, saved data and reply text
async function nextStep(c, customer, session, text) {
  const { step, data } = session;
  if (isGreeting(text)) {
    const { rows } = await c.query('SELECT * FROM products WHERE active AND stock > 0 ORDER BY id DESC LIMIT 10');
    if (!rows.length) return ['start', {}, 'Welcome to Istwa Sarees. No sarees are available right now.'];
    const list = rows.map((p, i) => `${i + 1}. ${p.name} - ${rs(p.price_paise)}`).join('\n');
    return ['list', { ids: rows.map(p => p.id) },
      `Namaste! Welcome to Istwa Sarees.\nChoose your saree (send the number):\n\n${list}`];
  }
  if (step === 'list') {
    const id = /^\d+$/.test(text) ? data.ids[Number(text) - 1] : undefined;
    const p = id && (await c.query('SELECT * FROM products WHERE id=$1 AND active AND stock > 0', [id])).rows[0];
    if (!p) return [step, data, `Please send a number from 1 to ${data.ids.length}, or Hi to see the list again.`];
    const photo = p.image_url ? `\nPhoto: ${p.image_url}` : '';
    return ['address', { productId: p.id },
      `You chose ${p.name} - ${rs(p.price_paise)}${photo}\n\nPlease send your name, full address and PIN code in one message.`];
  }
  if (step === 'address') {
    if (text.length < 15 || !/\b\d{6}\b/.test(text))
      return [step, data, 'Please send your name, full address and 6-digit PIN code in one message.'];
    const p = (await c.query('SELECT * FROM products WHERE id=$1 AND active AND stock > 0', [data.productId])).rows[0];
    if (!p) return ['start', {}, 'Sorry, that saree just sold out. Send Hi to see the list.'];
    const order = (await c.query(
      'INSERT INTO orders (customer_id, address, total_paise) VALUES ($1,$2,$3) RETURNING id',
      [customer.id, text.slice(0, 500), p.price_paise])).rows[0];
    await c.query('INSERT INTO order_items (order_id, product_id, price_paise) VALUES ($1,$2,$3)', [order.id, p.id, p.price_paise]);
    if (config.PAYMENT_MODE === 'off')
      return ['start', {},
        `Order IS${order.id} received\n${p.name}\nTotal: ${rs(p.price_paise)}\n\nOur team will message you here for payment. Thank you!`];
    const link = await payments.createLink({ orderId: order.id, amount: p.price_paise, phone: customer.phone });
    await c.query('INSERT INTO payments (order_id, gateway_link_id) VALUES ($1,$2)', [order.id, link.id]);
    return ['payment', { orderId: order.id, url: link.url },
      `Order IS${order.id}\n${p.name}\nTotal: ${rs(p.price_paise)}\n\nPay here:\n${link.url}`];
  }
  if (step === 'payment')
    return [step, data, `Please pay here to confirm your order:\n${data.url}\n\nOr send Hi to start again.`];
  return [step, data, 'Send Hi to see our sarees.'];
}

async function handleMessage({ id, phone, text }) {
  text = text.trim();
  if (isGreeting(text)) await syncFromWebsite();
  const out = await tx(async c => {
    const customer = (await c.query(
      `INSERT INTO customers (phone) VALUES ($1) ON CONFLICT (phone) DO UPDATE SET phone=$1 RETURNING *`, [phone])).rows[0];
    // The same WhatsApp message can arrive twice; handle it only once
    const fresh = await c.query(
      `INSERT INTO messages (customer_id, direction, wa_message_id, body) VALUES ($1,'in',$2,$3)
       ON CONFLICT (wa_message_id) DO NOTHING`, [customer.id, id, text]);
    if (!fresh.rowCount) return null;
    await c.query('INSERT INTO sessions (customer_id) VALUES ($1) ON CONFLICT DO NOTHING', [customer.id]);
    const session = (await c.query('SELECT * FROM sessions WHERE customer_id=$1 FOR UPDATE', [customer.id])).rows[0];
    const [step, data, reply] = await nextStep(c, customer, session, text);
    await c.query('UPDATE sessions SET step=$2, data=$3, updated_at=now() WHERE customer_id=$1', [customer.id, step, data]);
    return { customer, reply };
  });
  if (out) await whatsapp.send(out.customer.id, phone, out.reply);
}

// Called only after the payment gateway (or mock page) confirms payment
async function markPaid(linkId, paymentId, amount) {
  const done = await tx(async c => {
    const pay = (await c.query(
      `SELECT p.*, o.total_paise, o.customer_id, cu.phone FROM payments p
       JOIN orders o ON o.id=p.order_id JOIN customers cu ON cu.id=o.customer_id
       WHERE p.gateway_link_id=$1 FOR UPDATE OF p, o`, [linkId])).rows[0];
    if (!pay || pay.status === 'PAID') return null;
    if (amount != null && amount !== pay.total_paise) {
      console.error('Amount mismatch for order', pay.order_id);
      return null;
    }
    await c.query(`UPDATE payments SET status='PAID', gateway_payment_id=$2 WHERE id=$1`, [pay.id, paymentId]);
    const stock = await c.query(
      `UPDATE products SET stock = stock - 1 WHERE stock > 0
       AND id IN (SELECT product_id FROM order_items WHERE order_id=$1)`, [pay.order_id]);
    const status = stock.rowCount ? 'PAID' : 'PAID_NO_STOCK';
    await c.query('UPDATE orders SET status=$2 WHERE id=$1', [pay.order_id, status]);
    await c.query(`UPDATE sessions SET step='start', data='{}' WHERE customer_id=$1`, [pay.customer_id]);
    return { ...pay, status };
  });
  if (!done) return;
  const msg = done.status === 'PAID'
    ? `Payment received. Order IS${done.order_id} is confirmed. Thank you!`
    : `Payment received for order IS${done.order_id}. The saree just sold out; our team will contact you about a refund or another saree.`;
  await whatsapp.send(done.customer_id, done.phone, msg).catch(e => console.error(e.message));
}
module.exports = { handleMessage, markPaid, rs };
