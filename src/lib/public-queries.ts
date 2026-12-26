import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import { resolveQrAccessPolicy, type QrViewerContext } from "@/lib/qr-access";
import type {
  PublicGroupInfo,
  PublicQrScanResponse,
  PublicReceiptResponse,
  PublicShopInfo,
  PublicVariantCard,
  PublicVariantResponse,
  QrTagStatus,
  SizeAvailability,
} from "@/types/database";

interface RawVariantRow {
  id: string;
  group_id: string;
  color_label: string;
  image_urls: string[];
  retail_price: number;
  fabric_override: string | null;
  approval_status?: string | null;
  dress_items: Array<{ id: string; size_code: string; status: string }>;
}

interface RawGroupRow {
  id: string;
  shop_id: string;
  group_code: string;
  title: string;
  category: string | null;
  fabric_note: string | null;
  base_price: number;
}

interface RawShopRow {
  id: string;
  shop_code: string;
  name: string;
  phone: string | null;
  address: string | null;
  show_public_prices: boolean;
  qr_visibility_mode?: "public" | "staff_only" | null;
  qr_public_show_price?: boolean | null;
  billing_mode: "simple_receipt" | "tax_invoice";
  gstin: string | null;
}

function buildSizeAvailability(items: Array<{ size_code: string; status: string }>): {
  sizes: SizeAvailability[];
  availableCount: number;
} {
  const map = new Map<string, { available: number; total: number }>();
  let availableCount = 0;

  for (const item of items) {
    const key = (item.size_code || "FREE").toUpperCase();
    const cur = map.get(key) ?? { available: 0, total: 0 };
    cur.total += 1;
    if (item.status === "available") {
      cur.available += 1;
      availableCount += 1;
    }
    map.set(key, cur);
  }

  const sizeOrder = ["XS", "S", "M", "L", "XL", "XXL", "3XL", "FREE"];
  const sizes = Array.from(map.entries())
    .map(([size_code, counts]) => ({
      size_code,
      available_count: counts.available,
      total_count: counts.total,
    }))
    .sort((a, b) => {
      const ia = sizeOrder.indexOf(a.size_code);
      const ib = sizeOrder.indexOf(b.size_code);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.size_code.localeCompare(b.size_code);
    });

  return { sizes, availableCount };
}

function toPublicShop(shop: RawShopRow): PublicShopInfo {
  return {
    shop_code: shop.shop_code,
    name: shop.name,
    phone: shop.phone,
    address: shop.address,
    show_public_prices: shop.show_public_prices,
    qr_visibility_mode: shop.qr_visibility_mode === "staff_only" ? "staff_only" : "public",
    qr_public_show_price: shop.qr_public_show_price !== false,
  };
}

function toPublicGroup(group: RawGroupRow, showPrices: boolean): PublicGroupInfo {
  return {
    id: group.id,
    group_code: group.group_code,
    title: group.title,
    category: group.category,
    fabric_note: group.fabric_note,
    base_price: showPrices ? Number(group.base_price) : null,
  };
}

/**
 * Strictly strips cost_price, shelf_note, and any private staff metadata.
 */
export function toPublicVariantCard(
  variant: RawVariantRow,
  group: RawGroupRow,
  showPrices: boolean
): PublicVariantCard {
  const { sizes, availableCount } = buildSizeAvailability(variant.dress_items ?? []);
  const retail = Number(variant.retail_price);
  const base = Number(group.base_price);

  return {
    id: variant.id,
    color_label: variant.color_label,
    image_urls: variant.image_urls ?? [],
    retail_price: showPrices && Number.isFinite(retail) ? retail : null,
    approval_status: variant.approval_status ?? "approved",
    fabric_note: variant.fabric_override ?? group.fabric_note ?? null,
    is_price_override: showPrices ? Math.abs(retail - base) > 0.01 : false,
    sizes,
    available_count: availableCount,
  };
}

export async function fetchPublicQrScan(
  shortToken: string,
  viewer?: QrViewerContext | null
): Promise<PublicQrScanResponse> {
  const normalized = shortToken.trim().toUpperCase();
  const admin = createAdminSupabaseClient();

  const { data: tag } = await admin
    .from("qr_tags")
    .select("id, shop_id, tag_code, short_token, status")
    .eq("short_token", normalized)
    .maybeSingle();

  if (!tag) {
    return {
      state: "not_found",
      tag: null,
      shop: null,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  const { data: shop } = await admin
    .from("shops")
    .select("id, shop_code, name, phone, address, show_public_prices, qr_visibility_mode, qr_public_show_price, billing_mode, gstin")
    .eq("id", tag.shop_id)
    .single();

  const typedShopRow = shop as RawShopRow | null;
  const publicShop = typedShopRow ? toPublicShop(typedShopRow) : null;
  const policy = resolveQrAccessPolicy({
    qrVisibilityMode: typedShopRow?.qr_visibility_mode,
    qrPublicShowPrice: typedShopRow?.qr_public_show_price ?? typedShopRow?.show_public_prices,
    viewer,
    qrShopId: typedShopRow?.id,
    qrShopCode: typedShopRow?.shop_code,
  });

  const tagSummary = {
    tag_code: tag.tag_code as string,
    short_token: tag.short_token as string,
    status: tag.status as QrTagStatus,
  };

  // Strict server-side lock: staff_only returns ZERO garment/image/price data to outsiders
  if (!policy.canViewGarment) {
    return {
      state: "private_tag",
      viewer_state: policy.viewerState,
      price_hidden: true,
      tag: tagSummary,
      shop: publicShop ? { shop_code: publicShop.shop_code, name: publicShop.name, phone: null, address: null, show_public_prices: false, qr_visibility_mode: "staff_only", qr_public_show_price: false } : null,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  if (tag.status === "lost" || tag.status === "damaged" || tag.status === "retired") {
    return {
      state: "deactivated_tag",
      tag: tagSummary,
      shop: publicShop,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  if (tag.status === "available") {
    return {
      state: "unassigned_tag",
      tag: tagSummary,
      shop: publicShop,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  // Look up active dress_item bound to this tag (explicit safe column list)
  const { data: item } = await admin
    .from("dress_items")
    .select("id, variant_id, size_code, status")
    .eq("active_qr_tag_id", tag.id)
    .maybeSingle();

  if (!item) {
    return {
      state: "unassigned_tag",
      tag: tagSummary,
      shop: publicShop,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  // Explicit safe column list — NO cost_price, NO shelf_note
  const { data: variant } = await admin
    .from("design_variants")
    .select("id, group_id, color_label, image_urls, retail_price, fabric_override")
    .eq("id", item.variant_id)
    .single();

  if (!variant || !shop) {
    return {
      state: "not_found",
      tag: tagSummary,
      shop: publicShop,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  const { data: group } = await admin
    .from("dress_groups")
    .select("id, shop_id, group_code, title, category, fabric_note, base_price")
    .eq("id", variant.group_id)
    .single();

  if (!group) {
    return {
      state: "not_found",
      tag: tagSummary,
      shop: publicShop,
      group: null,
      scanned_item: null,
      scanned_variant: null,
      sibling_variants: [],
    };
  }

  const { data: groupVariants } = await admin
    .from("design_variants")
    .select(
      "id, group_id, color_label, image_urls, retail_price, fabric_override, is_archived, approval_status, dress_items(id, size_code, status)"
    )
    .eq("group_id", group.id)
    .order("created_at", { ascending: true });

  const showPrices = policy.canViewSellingPrice;
  const typedGroup = group as RawGroupRow;
  const rawGroupVariants = (groupVariants ?? []) as Array<RawVariantRow & { is_archived?: boolean | null }>;
  const allCards = rawGroupVariants.map((v) =>
    toPublicVariantCard(v, typedGroup, showPrices)
  );
  const visibleIds = new Set(
    rawGroupVariants
      .filter((v) => v.is_archived !== true && v.approval_status !== "rejected")
      .map((v) => v.id)
  );

  const scannedCard = allCards.find((c) => c.id === variant.id) ?? null;
  const siblings = allCards.filter(
    (c) => c.id !== variant.id && c.available_count > 0 && visibleIds.has(c.id)
  );

  return {
    state: item.status === "sold" ? "sold_item" : "available_item",
    viewer_state: policy.viewerState,
    price_hidden: !showPrices,
    tag: tagSummary,
    shop: publicShop,
    group: toPublicGroup(typedGroup, showPrices),
    scanned_item: {
      id: item.id as string,
      size_code: item.size_code as string,
      status: item.status as "available" | "reserved" | "sold" | "damaged",
    },
    scanned_variant: scannedCard,
    sibling_variants: siblings,
  };
}

function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 0) return null;
  if (digits.length <= 4) return "*".repeat(digits.length);
  return `${"*".repeat(digits.length - 4)}${digits.slice(-4)}`;
}

function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = email.trim();
  const atIdx = trimmed.indexOf("@");
  if (atIdx <= 0 || atIdx === trimmed.length - 1) return null;
  const domain = trimmed.slice(atIdx + 1);
  return `${trimmed[0]}***@${domain}`;
}

export async function fetchPublicVariant(
  variantId: string,
  viewer?: QrViewerContext | null
): Promise<PublicVariantResponse | null> {
  const admin = createAdminSupabaseClient();

  const { data: variant } = await admin
    .from("design_variants")
    .select("id, shop_id, group_id, color_label, image_urls, retail_price, fabric_override, is_archived, approval_status")
    .eq("id", variantId)
    .maybeSingle();

  if (!variant || variant.is_archived === true || variant.approval_status === "rejected") {
    return null;
  }

  const [{ data: shop }, { data: group }, { data: groupVariants }] = await Promise.all([
    admin
      .from("shops")
      .select("id, shop_code, name, phone, address, show_public_prices, qr_visibility_mode, qr_public_show_price, billing_mode, gstin")
      .eq("id", variant.shop_id)
      .single(),
    admin
      .from("dress_groups")
      .select("id, shop_id, group_code, title, category, fabric_note, base_price")
      .eq("id", variant.group_id)
      .single(),
    admin
      .from("design_variants")
      .select(
        "id, group_id, color_label, image_urls, retail_price, fabric_override, approval_status, dress_items(id, size_code, status)"
      )
      .eq("group_id", variant.group_id)
      .eq("is_archived", false)
      .neq("approval_status", "rejected")
      .order("created_at", { ascending: true }),
  ]);

  if (!shop || !group) return null;

  const typedShop = shop as RawShopRow;
  const policy = resolveQrAccessPolicy({
    qrVisibilityMode: typedShop.qr_visibility_mode,
    qrPublicShowPrice: typedShop.qr_public_show_price ?? typedShop.show_public_prices,
    viewer,
    qrShopId: typedShop.id,
    qrShopCode: typedShop.shop_code,
  });

  if (!policy.canViewGarment) {
    return {
      state: "private_tag",
      viewer_state: policy.viewerState,
      price_hidden: true,
      shop: {
        shop_code: typedShop.shop_code,
        name: typedShop.name,
        phone: null,
        address: null,
        show_public_prices: false,
        qr_visibility_mode: "staff_only",
        qr_public_show_price: false,
      },
      group: null,
      variant: null,
      sibling_variants: [],
    };
  }

  const showPrices = policy.canViewSellingPrice;
  const typedGroup = group as RawGroupRow;
  const allCards = ((groupVariants ?? []) as RawVariantRow[]).map((v) =>
    toPublicVariantCard(v, typedGroup, showPrices)
  );
  const target = allCards.find((c) => c.id === variant.id);
  if (!target) return null;

  return {
    state: "available",
    viewer_state: policy.viewerState,
    price_hidden: !showPrices,
    shop: toPublicShop(typedShop),
    group: toPublicGroup(typedGroup, showPrices),
    variant: target,
    sibling_variants: allCards.filter((c) => c.id !== variant.id && c.available_count > 0),
  };
}

export async function fetchPublicShopCatalog(shopCode: string) {
  const admin = createAdminSupabaseClient();

  const { data: shop } = await admin
    .from("shops")
    .select("id, shop_code, name, phone, address, show_public_prices, billing_mode, gstin")
    .eq("shop_code", shopCode.toUpperCase())
    .maybeSingle();

  if (!shop) return null;
  const typedShop = shop as RawShopRow;

  const { data: groups } = await admin
    .from("dress_groups")
    .select("id, shop_id, group_code, title, category, fabric_note, base_price")
    .eq("shop_id", typedShop.id)
    .order("created_at", { ascending: false });

  const { data: variants } = await admin
    .from("design_variants")
    .select(
      "id, group_id, color_label, image_urls, retail_price, fabric_override, approval_status, dress_items(id, size_code, status)"
    )
    .eq("shop_id", typedShop.id)
    .eq("is_archived", false)
    .neq("approval_status", "rejected");

  const variantsByGroup = new Map<string, RawVariantRow[]>();
  for (const v of (variants ?? []) as RawVariantRow[]) {
    const arr = variantsByGroup.get(v.group_id) ?? [];
    arr.push(v);
    variantsByGroup.set(v.group_id, arr);
  }

  const publicGroups = ((groups ?? []) as RawGroupRow[])
    .map((g) => {
      const cards = (variantsByGroup.get(g.id) ?? []).map((v) =>
        toPublicVariantCard(v, g, typedShop.show_public_prices)
      );
      const availableCards = cards.filter((c) => c.available_count > 0);
      return {
        ...toPublicGroup(g, typedShop.show_public_prices),
        available_count: availableCards.reduce((sum, c) => sum + c.available_count, 0),
        variants: availableCards,
      };
    })
    .filter((g) => g.available_count > 0);

  return {
    shop: toPublicShop(typedShop),
    groups: publicGroups,
  };
}

export async function fetchPublicReceipt(publicToken: string): Promise<PublicReceiptResponse | null> {
  const admin = createAdminSupabaseClient();

  const { data: invoice } = await admin
    .from("invoices")
    .select(
      "id, shop_id, transaction_id, invoice_number, invoice_type, customer_name, customer_phone, customer_email, subtotal, discount_amount, tax_amount, grand_total, amount_paid, balance_due, payment_status, due_at, settled_at, payment_note, supply_type, status, created_at"
    )
    .eq("public_token", publicToken)
    .maybeSingle();

  if (!invoice) return null;

  const [{ data: shop }, { data: items }, { data: payments }] = await Promise.all([
    admin
      .from("shops")
      .select("shop_code, name, phone, address, gstin, billing_mode, upi_id, receipt_footer")
      .eq("id", invoice.shop_id)
      .single(),
    admin
      .from("invoice_items")
      .select(
        "id, variant_id, description_snapshot, size_snapshot, hsn_code, hsn_snapshot, tag_code_snapshot, qty, unit_price, discount_amount, tax_rate, tax_amount, cgst_amount, sgst_amount, igst_amount, line_total, line_status"
      )
      .eq("invoice_id", invoice.id),
    admin
      .from("invoice_payments")
      .select("method, amount, reference_note, paid_at, is_settlement")
      .eq("invoice_id", invoice.id)
      .order("paid_at", { ascending: true }),
  ]);

  if (!shop) return null;

  const invAny = invoice as Record<string, unknown>;
  const maskedEmail = maskEmail(invAny.customer_email as string | null | undefined);
  const grandTotal = Number(invoice.grand_total);
  const balanceDue = Number(invAny.balance_due ?? 0);
  const amountPaid =
    invAny.amount_paid !== undefined && invAny.amount_paid !== null
      ? Number(invAny.amount_paid)
      : Math.max(0, grandTotal - balanceDue);

  const publicInvoice: PublicReceiptResponse["invoice"] & {
    customer_email?: string | null;
    payment_status?: string;
    amount_paid?: number;
    balance_due?: number;
    due_at?: string | null;
    settled_at?: string | null;
    payment_note?: string | null;
    supply_type?: string | null;
  } = {
    transaction_id: (invAny.transaction_id as string | undefined) ?? invoice.invoice_number,
    invoice_number: invoice.invoice_number,
    invoice_type: invoice.invoice_type,
    customer_name: invoice.customer_name,
    customer_phone: maskPhone(invoice.customer_phone),
    ...(maskedEmail ? { customer_email: maskedEmail } : {}),
    subtotal: Number(invoice.subtotal),
    discount_amount: Number(invoice.discount_amount),
    tax_amount: Number(invoice.tax_amount),
    grand_total: grandTotal,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: (invAny.payment_status as string | undefined) ?? (balanceDue > 0 ? "partial" : "paid"),
    due_at: (invAny.due_at as string | null | undefined) ?? null,
    settled_at: (invAny.settled_at as string | null | undefined) ?? null,
    payment_note: (invAny.payment_note as string | null | undefined) ?? null,
    supply_type: (invAny.supply_type as string | null | undefined) ?? "intra_state",
    status: invoice.status,
    created_at: invoice.created_at,
  };

  const paymentHistory = (payments ?? []).map((p) => {
    const pAny = p as Record<string, unknown>;
    return {
      paid_at: (pAny.paid_at as string | null | undefined) ?? invoice.created_at,
      method: String(p.method),
      amount: Number(p.amount),
      is_settlement: Boolean(pAny.is_settlement),
    };
  });

  return {
    shop: shop as PublicReceiptResponse["shop"],
    invoice: publicInvoice,
    items: (items ?? []).map((it) => {
      const itAny = it as Record<string, unknown>;
      return {
        ...it,
        hsn_code: (itAny.hsn_code as string | null | undefined) ?? it.hsn_snapshot ?? null,
        unit_price: Number(it.unit_price),
        discount_amount: Number(it.discount_amount),
        tax_rate: Number(it.tax_rate),
        tax_amount: Number(it.tax_amount),
        cgst_amount: Number(itAny.cgst_amount ?? 0),
        sgst_amount: Number(itAny.sgst_amount ?? 0),
        igst_amount: Number(itAny.igst_amount ?? 0),
        line_total: Number(it.line_total),
      };
    }),
    payments: (payments ?? []).map((p) => ({
      method: p.method,
      amount: Number(p.amount),
      reference_note: p.reference_note,
    })),
    payment_history: paymentHistory,
  } as PublicReceiptResponse;
}
