// Sends WhatsApp text replies through MSG91 or the Meta Cloud API (WA_PROVIDER).
const config = require('./config');
const { pool } = require('./db');
const outbox = []; // used only in mock mode

async function send(customerId, phone, body) {
  if (config.WA_MODE === 'mock') outbox.push({ phone, body });
  else if (config.WA_PROVIDER === 'msg91') {
    const res = await fetch('https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/', {
      method: 'POST',
      headers: { authkey: config.MSG91_AUTHKEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ integrated_number: config.MSG91_NUMBER, recipient_number: phone, content_type: 'text', text: body }),
      signal: AbortSignal.timeout(15000),
    });
    const reply = await res.text();
    if (!res.ok || /"(hasError"\s*:\s*true|type"\s*:\s*"error)/.test(reply))
      throw new Error(`MSG91 send failed ${res.status}: ${reply}`);
    console.log('MSG91 accepted a reply');
  } else {
    const res = await fetch(`https://graph.facebook.com/${config.WA_API_VERSION}/${config.WA_PHONE_NUMBER_ID}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.WA_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone, type: 'text', text: { body } }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`WhatsApp send failed ${res.status}: ${await res.text()}`);
  }
  await pool.query(`INSERT INTO messages (customer_id, direction, body) VALUES ($1,'out',$2)`, [customerId, body]);
}
module.exports = { send, outbox };
