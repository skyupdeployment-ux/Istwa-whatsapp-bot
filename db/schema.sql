CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY, phone TEXT UNIQUE NOT NULL, name TEXT, created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS sessions (
  customer_id INT PRIMARY KEY REFERENCES customers(id), step TEXT NOT NULL DEFAULT 'start',
  data JSONB NOT NULL DEFAULT '{}', updated_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY, external_id TEXT UNIQUE, name TEXT NOT NULL,
  price_paise INT NOT NULL CHECK (price_paise > 0), stock INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
  image_url TEXT, active BOOLEAN NOT NULL DEFAULT true);
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY, customer_id INT NOT NULL REFERENCES customers(id),
  address TEXT NOT NULL, total_paise INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'AWAITING_PAYMENT', created_at TIMESTAMPTZ DEFAULT now());
CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY, order_id INT NOT NULL REFERENCES orders(id),
  product_id INT NOT NULL REFERENCES products(id), qty INT NOT NULL DEFAULT 1, price_paise INT NOT NULL);
CREATE TABLE IF NOT EXISTS payments (
  id SERIAL PRIMARY KEY, order_id INT NOT NULL REFERENCES orders(id),
  gateway_link_id TEXT UNIQUE NOT NULL, gateway_payment_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'PENDING');
CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY, customer_id INT REFERENCES customers(id), direction TEXT NOT NULL,
  wa_message_id TEXT UNIQUE, body TEXT, created_at TIMESTAMPTZ DEFAULT now());
