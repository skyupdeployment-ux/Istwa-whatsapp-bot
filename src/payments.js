const crypto = require('crypto');
const config = require('./config');

async function createLink({ orderId, amount, phone }) {
  if (config.PAYMENT_MODE === 'mock') {
    const id = 'mock_' + crypto.randomBytes(8).toString('hex');
    return { id, url: `${config.BASE_URL}/mock-pay/${id}` };
  }
  const auth = Buffer.from(`${config.RAZORPAY_KEY_ID}:${config.RAZORPAY_KEY_SECRET}`).toString('base64');
  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount, currency: 'INR',
      reference_id: `IS${orderId}-${Date.now()}`,
      description: `Istwa Sarees order IS${orderId}`,
      customer: { contact: '+' + phone },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Razorpay error ${res.status}: ${await res.text()}`);
  const link = await res.json();
  return { id: link.id, url: link.short_url };
}

// Checks an HMAC-SHA256 signature over the raw request body
function validSignature(raw, secret, signature) {
  if (!raw || !signature) return false;
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(expected), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
module.exports = { createLink, validSignature };
