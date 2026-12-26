export type ShopRole = "owner" | "admin" | "billing_manager" | "salesperson";
export type StaffRole = ShopRole;
export type BillingMode = "simple_receipt" | "tax_invoice";
export type QrTagStatus = "available" | "assigned" | "lost" | "damaged" | "retired";
export type DressItemStatus = "available" | "reserved" | "sold" | "damaged";
export type InvoiceStatus = "completed" | "partially_returned" | "returned" | "voided";
export type PaymentMethod = "cash" | "upi" | "card" | "store_credit";
export type StickerPreset = "50-up" | "65-up" | "96-up";

export type QrTagEventType =
  | "batch_created"
  | "assigned"
  | "replaced"
  | "unclipped_freed"
  | "marked_lost"
  | "marked_damaged"
  | "marked_retired"
  | "sold"
  | "returned"
  | "moved_group";

export interface Shop {
  id: string;
  shop_code: string;
  name: string;
  phone: string | null;
  address: string | null;
  billing_mode: BillingMode;
  is_tax_inclusive?: boolean;
  gstin: string | null;
  show_public_prices: boolean;
  next_tag_seq: number;
  next_batch_no: number;
  next_invoice_seq: number;
  next_group_seq?: number;
  created_at: string;
}

export interface CacheInvalidationTarget {
  shopId: string;
  shopCode?: string;
  shortTokens?: string[];
  variantIds?: string[];
  groupIds?: string[];
  dateStr?: string;
}

export interface CheckoutRpcResult {
  invoice_id: string;
  invoice_number: string;
  public_token: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  grand_total: number;
  pending_unclip_tags: Array<{
    tag_id: string;
    qr_tag_id?: string;
    tag_code: string;
    short_token: string;
    dress_item_id: string;
  }>;
  short_tokens: string[];
  variant_ids: string[];
  group_ids: string[];
}

export interface ShopMember {
  id: string;
  shop_id: string;
  user_id: string;
  role: ShopRole;
  is_active: boolean;
  created_at: string;
}

export interface QrTag {
  id: string;
  shop_id: string;
  tag_code: string;
  short_token: string;
  batch_no: number;
  status: QrTagStatus;
  updated_at: string;
}

export interface DressGroup {
  id: string;
  shop_id: string;
  group_code: string;
  title: string;
  category: string | null;
  fabric_note: string | null;
  base_price: number;
  created_at: string;
}

export interface DressGroupWithCounts extends DressGroup {
  available_count: number;
  sold_count: number;
  total_count: number;
  variant_count: number;
  derived_status: "active" | "completed" | "empty";
  primary_image_url: string | null;
}

export interface DesignVariant {
  id: string;
  shop_id: string;
  group_id: string;
  origin_group_id: string | null;
  color_label: string;
  image_urls: string[];
  retail_price: number;
  cost_price?: number | null; // STAFF ONLY — stripped from public APIs
  fabric_override: string | null;
  hsn_code: string | null;
  tax_rate: number;
  created_at: string;
}

export interface DressItem {
  id: string;
  shop_id: string;
  variant_id: string;
  size_code: string;
  shelf_note?: string | null; // STAFF ONLY — stripped from public APIs
  active_qr_tag_id: string | null;
  status: DressItemStatus;
  sold_at: string | null;
  created_at: string;
}

export interface Invoice {
  id: string;
  public_token: string;
  shop_id: string;
  invoice_number: string;
  invoice_type: BillingMode;
  customer_name: string | null;
  customer_phone: string | null;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  grand_total: number;
  status: InvoiceStatus;
  created_by: string | null;
  created_at: string;
}

export interface InvoiceItem {
  id: string;
  invoice_id: string;
  dress_item_id: string | null;
  variant_id: string | null;
  tag_code_snapshot: string | null;
  description_snapshot: string;
  size_snapshot: string | null;
  hsn_snapshot: string | null;
  qty: number;
  unit_price: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  line_total: number;
  line_status: "sold" | "returned";
  returned_at: string | null;
}

export interface InvoicePayment {
  id: string;
  invoice_id: string;
  method: PaymentMethod;
  amount: number;
  reference_note: string | null;
  created_at: string;
}

export interface QrTagEvent {
  id: string;
  shop_id: string;
  qr_tag_id: string | null;
  dress_item_id: string | null;
  variant_id: string | null;
  from_group_id: string | null;
  to_group_id: string | null;
  event_type: QrTagEventType;
  note: string | null;
  actor_id: string | null;
  created_at: string;
}

/* ── Public Safe Payloads (NEVER include cost_price or shelf_note) ── */

export interface SizeAvailability {
  size_code: string;
  available_count: number;
  total_count: number;
}

export interface PublicVariantCard {
  id: string;
  color_label: string;
  image_urls: string[];
  retail_price: number | null; // null if shop.show_public_prices === false
  approval_status?: string;
  fabric_note: string | null;
  is_price_override: boolean;
  sizes: SizeAvailability[];
  available_count: number;
}

export interface PublicGroupInfo {
  id: string;
  group_code: string;
  title: string;
  category: string | null;
  fabric_note: string | null;
  base_price: number | null;
}

export interface PublicShopInfo {
  shop_code: string;
  name: string;
  phone: string | null;
  address: string | null;
  show_public_prices: boolean;
  qr_visibility_mode?: "public" | "staff_only";
  qr_public_show_price?: boolean;
}

export interface PublicQrScanResponse {
  state: "available_item" | "sold_item" | "unassigned_tag" | "deactivated_tag" | "not_found" | "private_tag";
  viewer_state?: "same_shop" | "unauthenticated" | "other_shop";
  price_hidden?: boolean;
  tag: {
    tag_code: string;
    short_token: string;
    status: QrTagStatus;
  } | null;
  shop: PublicShopInfo | null;
  group: PublicGroupInfo | null;
  scanned_item: {
    id: string;
    size_code: string;
    status: DressItemStatus;
  } | null;
  scanned_variant: PublicVariantCard | null;
  sibling_variants: PublicVariantCard[];
}

export interface PublicVariantResponse {
  state?: "available" | "private_tag";
  viewer_state?: "same_shop" | "unauthenticated" | "other_shop";
  price_hidden?: boolean;
  shop: PublicShopInfo;
  group: PublicGroupInfo | null;
  variant: PublicVariantCard | null;
  sibling_variants: PublicVariantCard[];
}

export interface PublicReceiptResponse {
  shop: {
    shop_code: string;
    name: string;
    phone: string | null;
    address: string | null;
    gstin: string | null;
    billing_mode: BillingMode;
  };
  invoice: {
    transaction_id?: string;
    invoice_number: string;
    invoice_type: BillingMode;
    customer_name: string | null;
    customer_phone: string | null;
    subtotal: number;
    discount_amount: number;
    tax_amount: number;
    grand_total: number;
    status: InvoiceStatus;
    created_at: string;
  };
  items: Array<{
    id: string;
    variant_id: string | null;
    description_snapshot: string;
    size_snapshot: string | null;
    hsn_snapshot: string | null;
    tag_code_snapshot: string | null;
    qty: number;
    unit_price: number;
    discount_amount: number;
    tax_rate: number;
    tax_amount: number;
    line_total: number;
    line_status: "sold" | "returned";
  }>;
  payments: Array<{
    method: PaymentMethod;
    amount: number;
    reference_note: string | null;
  }>;
}
