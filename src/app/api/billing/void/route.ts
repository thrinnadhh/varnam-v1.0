import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { invalidateInventoryCache } from "@/lib/cache";
import { recordAuditLog } from "@/lib/audit/logger";
import { mapRpcErrorToHttpStatus } from "@/lib/qr-tokens";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const voidSchema = z.object({
  invoice_id: z.string().uuid(),
  reason: z.string().trim().max(240).optional(),
});

/**
 * POST /api/billing/void
 * Owner & Admin ONLY (`billing:void_invoice`).
 */
export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "billing:void_invoice");
  if (!guard.ok) return guard.response;

  const subCheck = await requireActiveSubscription(guard.access.shopId);
  if (!subCheck.ok) return subCheck.response;

  if (guard.access.role === "admin") {
    const admin = createAdminSupabaseClient();
    const { data: selfMem } = await admin
      .from("shop_members")
      .select("can_update_bills")
      .eq("shop_id", guard.access.shopId)
      .eq("user_id", guard.access.user.id)
      .maybeSingle();
    if (selfMem && selfMem.can_update_bills === false) {
      return NextResponse.json(
        { error: "Forbidden: Shop Owner has disabled your bill update permission." },
        { status: 403 }
      );
    }
  }

  try {
    const body = await req.json();
    const parsed = voidSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid void payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { data, error } = await guard.access.supabase.rpc("void_invoice", {
      p_shop_id: guard.access.shopId,
      p_invoice_id: parsed.data.invoice_id,
      p_reason: parsed.data.reason ?? null,
      p_actor_id: guard.access.user.id,
    });

    if (error) {
      const mapped = mapRpcErrorToHttpStatus(error.message);
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }

    const voidResult = (data ?? {}) as {
      transaction_id?: string;
      invoice_number?: string;
      short_tokens?: string[];
      variant_ids?: string[];
      group_ids?: string[];
    };
    await Promise.all([
      invalidateInventoryCache({
        shopId: guard.access.shopId,
        shopCode: guard.access.shopCode,
        shortTokens: voidResult.short_tokens,
        variantIds: voidResult.variant_ids,
        groupIds: voidResult.group_ids,
      }),
      recordAuditLog({
        shopId: guard.access.shopId,
        branchId: guard.access.branchId,
        actorUserId: guard.access.user.id,
        actorRole: guard.access.role,
        action: "invoice_voided",
        entityType: "invoice",
        entityId: parsed.data.invoice_id,
        displayCode: voidResult.transaction_id ?? voidResult.invoice_number ?? null,
        reason: parsed.data.reason ?? "Invoice voided",
        after: {
          invoice_id: parsed.data.invoice_id,
          transaction_id: voidResult.transaction_id ?? null,
          reason: parsed.data.reason ?? null,
        },
      }),
    ]);

    return NextResponse.json(data);
  } catch (err) {
    console.error("POST /api/billing/void error:", err);
    return NextResponse.json({ error: "Failed to void invoice" }, { status: 500 });
  }
}
