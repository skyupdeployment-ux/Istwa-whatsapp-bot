// End-to-end test in mock mode. Use a separate empty TEST database: it adds test orders.
process.env.WA_MODE = 'mock'; process.env.PAYMENT_MODE = 'mock'; process.env.PRODUCTS_API_URL = '';
process.env.ADMIN_KEY = 'test-admin-key-123456';
const assert = require('assert');
const app = require('./src/server');
const { pool } = require('./src/db');
const server = app.listen(0, async () => {
  const url = 'http://localhost:' + server.address().port;
  const json = { 'Content-Type': 'application/json' };
  const admin = { ...json, 'x-admin-key': process.env.ADMIN_KEY };
  const say = async text => (await (await fetch(url + '/dev/message', { method: 'POST', headers: json, body: JSON.stringify({ text }) })).json()).replies[0];
  try {
    assert.match(await say('Hi'), /Choose your saree/);
    assert.match(await say('1'), /You chose/);
    assert.match(await say('short'), /PIN code/);
    const bill = await say('Test User, 12 Test Street, Bengaluru 560092');
    assert.match(bill, /Pay here/);
    const id = bill.match(/mock_\w+/)[0];
    await fetch(url + '/mock-pay/' + id, { method: 'POST' });
    await fetch(url + '/mock-pay/' + id, { method: 'POST' }); // repeat must not count twice
    const out = await (await fetch(url + '/dev/outbox')).json();
    assert.equal(out.filter(m => /Payment received/.test(m)).length, 1);
    assert.equal((await fetch(url + '/api/orders')).status, 401);
    const orders = await (await fetch(url + '/api/orders', { headers: admin })).json();
    assert.equal(orders[0].status, 'PAID');
    const ship = await fetch(url + '/api/orders/' + orders[0].id, { method: 'PATCH', headers: admin, body: '{"status":"SHIPPED"}' });
    assert.equal(ship.status, 200);
    console.log('ALL TESTS PASSED');
  } catch (e) { console.error(e); process.exitCode = 1; }
  server.close(); await pool.end();
});
