const fs = require('fs'), path = require('path');
const { pool } = require('../src/db');
(async () => {
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM products');
  if (!rows[0].n && !process.env.PRODUCTS_API_URL) {
    await pool.query(`INSERT INTO products (name, price_paise, stock) VALUES
      ('Kanjivaram Silk (sample)',649900,5), ('Banarasi Silk (sample)',529900,5),
      ('Soft Cotton (sample)',129900,10), ('Printed Cotton (sample)',89900,10)`);
  }
  console.log('Database ready');
  await pool.end();
})().catch(e => { console.error(e.message); process.exit(1); });
