-- Varnam Boutique QR Inventory, Assisted Selling & Counter Billing
-- 001_initial_schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Shops
CREATE TABLE shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_code text UNIQUE NOT NULL CHECK (shop_code ~ '^[A-Z0-9]{3,5}$'),
  name text NOT NULL,
  phone text,
  address text,
  billing_mode text NOT NULL DEFAULT 'simple_receipt'
    CHECK (billing_mode IN ('simple_receipt', 'tax_invoice')),
  gstin text,
  show_public_prices boolean NOT NULL DEFAULT true,
  staff_pin_hash text, -- scrypt hash (salt:derivedHex) for quick floor handover unlock
  next_tag_seq int NOT NULL DEFAULT 1,
  next_batch_no int NOT NULL DEFAULT 1,
  next_invoice_seq int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Shop Staff Memberships (Multi-tenant RBAC)
CREATE TABLE shop_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'salesperson', 'cashier')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, user_id)
);

-- 3. Physical QR Tags
CREATE TABLE qr_tags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  tag_code text UNIQUE NOT NULL,       -- e.g. 'VRN-0412'
  short_token text UNIQUE NOT NULL,    -- 6-char Base32, e.g. 'K7M9P2' for /q/K7M9P2
  batch_no int NOT NULL,
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'assigned', 'lost', 'damaged', 'retired')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Dress Groups (Style Groups shown together on floor)
CREATE TABLE dress_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  group_code text NOT NULL,            -- e.g. 'GRP-104'
  title text NOT NULL,
  category text,
  fabric_note text,
  base_price numeric(10,2) NOT NULL CHECK (base_price >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, group_code)
);

-- 5. Design Variants (Permanent /v/<id> entity holding shared photos & color)
CREATE TABLE design_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  group_id uuid NOT NULL REFERENCES dress_groups(id) ON DELETE CASCADE,
  origin_group_id uuid REFERENCES dress_groups(id) ON DELETE SET NULL,
  color_label text NOT NULL,
  image_urls text[] NOT NULL CHECK (cardinality(image_urls) >= 1),
  retail_price numeric(10,2) NOT NULL CHECK (retail_price >= 0),
  cost_price numeric(10,2),            -- STAFF ONLY
  fabric_override text,
  hsn_code text,
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Physical Dress Pieces (Individual pieces with size, rack note & active QR)
CREATE TABLE dress_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  variant_id uuid NOT NULL REFERENCES design_variants(id) ON DELETE CASCADE,
  size_code text NOT NULL DEFAULT 'FREE',
  shelf_note text,                     -- STAFF ONLY
  active_qr_tag_id uuid REFERENCES qr_tags(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'available'
    CHECK (status IN ('available', 'reserved', 'sold', 'damaged')),
  sold_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Single source of truth: 1 physical QR tag binds to at most 1 dress item
CREATE UNIQUE INDEX uniq_active_qr_on_item
  ON dress_items (active_qr_tag_id)
  WHERE active_qr_tag_id IS NOT NULL;

CREATE INDEX idx_dress_items_shop_status ON dress_items (shop_id, status);
CREATE INDEX idx_dress_items_variant ON dress_items (variant_id);
CREATE INDEX idx_design_variants_group ON design_variants (group_id);
CREATE INDEX idx_qr_tags_shop_status ON qr_tags (shop_id, status);
CREATE INDEX idx_qr_tags_shop_batch ON qr_tags (shop_id, batch_no);

-- 7. Invoices (Counter Billing)
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_token uuid UNIQUE NOT NULL DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  invoice_number text NOT NULL,
  invoice_type text NOT NULL CHECK (invoice_type IN ('simple_receipt', 'tax_invoice')),
  customer_name text,
  customer_phone text,
  subtotal numeric(10,2) NOT NULL,
  discount_amount numeric(10,2) NOT NULL DEFAULT 0,
  tax_amount numeric(10,2) NOT NULL DEFAULT 0,
  grand_total numeric(10,2) NOT NULL,
  status text NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'partially_returned', 'returned', 'voided')),
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (shop_id, invoice_number)
);

-- 8. Invoice Line Items (Dress pieces + Non-QR add-ons)
CREATE TABLE invoice_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  dress_item_id uuid REFERENCES dress_items(id) ON DELETE SET NULL,
  variant_id uuid REFERENCES design_variants(id) ON DELETE SET NULL,
  tag_code_snapshot text,
  description_snapshot text NOT NULL,
  size_snapshot text,
  hsn_snapshot text,
  qty int NOT NULL DEFAULT 1 CHECK (qty > 0),
  unit_price numeric(10,2) NOT NULL,
  discount_amount numeric(10,2) NOT NULL DEFAULT 0,
  tax_rate numeric(5,2) NOT NULL DEFAULT 0,
  tax_amount numeric(10,2) NOT NULL DEFAULT 0,
  line_total numeric(10,2) NOT NULL,
  line_status text NOT NULL DEFAULT 'sold'
    CHECK (line_status IN ('sold', 'returned')),
  returned_at timestamptz
);

-- 9. Split Payments
CREATE TABLE invoice_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id uuid NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  method text NOT NULL CHECK (method IN ('cash', 'upi', 'card', 'store_credit')),
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  reference_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 10. Full Audit Trail (Used by Admin Graph ghost links & Tag History)
CREATE TABLE qr_tag_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  qr_tag_id uuid REFERENCES qr_tags(id) ON DELETE SET NULL,
  dress_item_id uuid REFERENCES dress_items(id) ON DELETE SET NULL,
  variant_id uuid REFERENCES design_variants(id) ON DELETE SET NULL,
  from_group_id uuid REFERENCES dress_groups(id) ON DELETE SET NULL,
  to_group_id uuid REFERENCES dress_groups(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN (
    'batch_created', 'assigned', 'replaced', 'unclipped_freed',
    'marked_lost', 'marked_damaged', 'sold', 'returned', 'moved_group'
  )),
  note text,
  actor_id uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_qr_events_shop_created ON qr_tag_events (shop_id, created_at DESC);
CREATE INDEX idx_qr_events_groups ON qr_tag_events (from_group_id, to_group_id);
CREATE INDEX idx_invoices_shop_created ON invoices (shop_id, created_at DESC);
CREATE INDEX idx_invoice_items_invoice ON invoice_items (invoice_id);
CREATE INDEX idx_invoice_payments_invoice ON invoice_payments (invoice_id);
