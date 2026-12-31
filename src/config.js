require('dotenv').config({ quiet: true });
const e = process.env;
const need = keys => {
  const missing = keys.filter(k => !e[k]);
  if (missing.length) throw new Error('Missing in .env: ' + missing.join(', '));
};
need(['DATABASE_URL']);
if (!['mock', 'live'].includes(e.WA_MODE)) throw new Error('WA_MODE must be mock or live');
if (!['mock', 'live', 'off'].includes(e.PAYMENT_MODE)) throw new Error('PAYMENT_MODE must be mock, live or off');
e.WA_PROVIDER = e.WA_PROVIDER || 'msg91';
if (!['msg91', 'meta'].includes(e.WA_PROVIDER)) throw new Error('WA_PROVIDER must be msg91 or meta');
if (e.WA_MODE === 'live') {
  if (e.WA_PROVIDER === 'meta') need(['WA_TOKEN', 'WA_PHONE_NUMBER_ID', 'WA_VERIFY_TOKEN', 'WA_APP_SECRET', 'WA_API_VERSION']);
  else {
    need(['MSG91_AUTHKEY', 'MSG91_NUMBER', 'MSG91_WEBHOOK_SECRET']);
    if (e.MSG91_WEBHOOK_SECRET.length < 16) throw new Error('MSG91_WEBHOOK_SECRET must be 16 or more characters');
  }
}
if (e.PAYMENT_MODE === 'live') need(['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'BASE_URL']);
// Free "mock payments" must never be reachable by real customers
// "off" = take the order without a payment link
if (e.WA_MODE === 'live' && e.PAYMENT_MODE === 'mock') throw new Error('WA_MODE=live needs PAYMENT_MODE=live or off');
module.exports = e;
