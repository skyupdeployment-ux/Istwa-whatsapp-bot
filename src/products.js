const config = require('./config');
const { pool } = require('./db');

// If PRODUCTS_API_URL is set, copy the website's sarees into our database.
// Expected JSON: [{ "id": "12", "name": "...", "price": 1299, "stock": 3, "image_url": "..." }]
async function syncFromWebsite() {
  if (!config.PRODUCTS_API_URL) return;
  try {
    const res = await fetch(config.PRODUCTS_API_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error('status ' + res.status);
    const list = await res.json();
    if (!Array.isArray(list)) throw new Error('response is not a list');
    const ids = [];
    for (const p of list) {
      const paise = Math.round(Number(p.price) * 100);
      if (p.id == null || !p.name || !(paise > 0)) continue;
      ids.push(String(p.id));
      await pool.query(
        `INSERT INTO products (external_id, name, price_paise, stock, image_url, active)
         VALUES ($1,$2,$3,$4,$5,true)
         ON CONFLICT (external_id) DO UPDATE SET name=$2, price_paise=$3, stock=$4, image_url=$5, active=true`,
        [String(p.id), p.name, paise, Math.max(0, parseInt(p.stock, 10) || 0), p.image_url || null]);
    }
    await pool.query('UPDATE products SET active=false WHERE external_id IS NULL OR NOT (external_id = ANY($1))', [ids]);
  } catch (err) {
    console.error('Website saree sync failed, using last saved list:', err.message);
  }
}
module.exports = { syncFromWebsite };
