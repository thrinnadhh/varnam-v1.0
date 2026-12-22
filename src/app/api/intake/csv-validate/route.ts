import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { getShopSubscriptionSnapshot } from "@/lib/subscription-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const validateSchema = z.object({
  column_mapping: z.record(z.string(), z.string()),
  rows: z.array(z.record(z.string(), z.unknown())).min(1).max(500),
});

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = validateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid validation payload" }, { status: 400 });
  }

  const mapping: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed.data.column_mapping)) {
    mapping[k.trim().toLowerCase()] = String(v).trim().toLowerCase();
  }

  const sub = await getShopSubscriptionSnapshot(access.shopId);
  const remainingQuota = sub
    ? Math.max(0, sub.max_active_dresses - sub.active_dresses_count)
    : 999999;

  const admin = createAdminSupabaseClient();
  const { data: boundTags } = await admin
    .from("qr_tags")
    .select("display_code, status")
    .eq("shop_id", access.shopId)
    .neq("status", "available");

  const usedTagCodes = new Set(
    (boundTags ?? []).map((t) => String(t.display_code).toUpperCase())
  );

  const rowErrors: Array<{ row_index: number; raw_row: Record<string, unknown>; reason: string }> = [];
  let duplicateCount = 0;
  let readyCount = 0;

  parsed.data.rows.forEach((raw, idx) => {
    const row: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw)) {
      row[k.trim().toLowerCase()] = v == null ? "" : String(v).trim();
    }

    const pick = (f: string) => (mapping[f] ? row[mapping[f]] || "" : "");
    const groupName = pick("group_name");
    const variantName = pick("variant_name") || pick("color");
    const priceRaw = pick("retail_price").replace(/[₹,\s]/g, "");
    const price = Number(priceRaw);
    const qrRaw = pick("qr_code").toUpperCase();

    if (!groupName || !variantName || !Number.isFinite(price) || price < 0) {
      rowErrors.push({
        row_index: idx + 1,
        raw_row: raw,
        reason: "Missing required group_name, variant_name, or valid retail_price",
      });
      return;
    }

    if (qrRaw) {
      const normalized = /^\d{1,6}$/.test(qrRaw)
        ? `${access.shopCode}-${qrRaw.padStart(Math.max(4, qrRaw.length), "0")}`
        : qrRaw;
      if (usedTagCodes.has(normalized)) {
        duplicateCount += 1;
        rowErrors.push({
          row_index: idx + 1,
          raw_row: raw,
          reason: `QR tag ${normalized} is already in use or retired`,
        });
        return;
      }
    }

    readyCount += 1;
  });

  return NextResponse.json({
    ready_count: readyCount,
    error_count: rowErrors.length,
    duplicate_count: duplicateCount,
    remaining_quota: remainingQuota,
    exceeds_quota: readyCount > remainingQuota,
    row_errors: rowErrors,
  });
}
