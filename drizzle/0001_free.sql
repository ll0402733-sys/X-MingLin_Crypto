CREATE SCHEMA IF NOT EXISTS free_shop;
CREATE TABLE IF NOT EXISTS free_shop.settings (
  id integer PRIMARY KEY CHECK (id=1),
  name text NOT NULL DEFAULT '我的商店', logo text NOT NULL DEFAULT '',
  notice text NOT NULL DEFAULT '', contact text NOT NULL DEFAULT ''
);
INSERT INTO free_shop.settings (id) VALUES (1) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS free_shop.products (
  id uuid PRIMARY KEY, name text NOT NULL, category text NOT NULL, description text NOT NULL,
  image text NOT NULL, price integer NOT NULL CHECK (price BETWEEN 1 AND 10000000),
  stock integer NOT NULL CHECK (stock >= 0), rank integer NOT NULL,
  active boolean NOT NULL, revision integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS free_shop.orders (
  id varchar(32) PRIMARY KEY, lookup_hash text NOT NULL UNIQUE, product_id uuid NOT NULL REFERENCES free_shop.products,
  product_name text NOT NULL, quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  total integer NOT NULL CHECK (total > 0), status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','expired','paid','review','delivered','refunded')),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
  trade_no text UNIQUE, merchant text NOT NULL, delivery text NOT NULL DEFAULT '',
  refund_fen integer NOT NULL DEFAULT 0 CHECK(refund_fen >= 0 AND refund_fen <= total),
  refund_ref text NOT NULL DEFAULT '', refunded_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_expiry ON free_shop.orders(expires_at) WHERE status='pending';
CREATE TABLE IF NOT EXISTS free_shop.refunds (
  reference text PRIMARY KEY, order_id varchar(32) NOT NULL REFERENCES free_shop.orders,
  amount integer NOT NULL CHECK (amount > 0), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS free_shop.throttle (
  bucket text PRIMARY KEY, hits integer NOT NULL, until_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS free_shop.sessions (
  hash text PRIMARY KEY, expires_at timestamptz NOT NULL
);
