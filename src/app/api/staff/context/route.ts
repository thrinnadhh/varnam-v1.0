import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/lib/auth-guard";

/**
 * GET /api/staff/context
 * Returns authenticated user + active shop memberships.
 * NEVER selects or exposes staff_pin_hash into Worker memory.
 */
export async function GET() {
  const auth = await getAuthenticatedUser();
  if (!auth.ok) return auth.response;

  const { data: memberships, error } = await auth.supabase
    .from("shop_members")
    .select(
      "id, shop_id, role, is_active, shops(id, shop_code, name, phone, address, billing_mode, is_tax_inclusive, gstin, show_public_prices, next_tag_seq, next_batch_no, next_invoice_seq, next_group_seq)"
    )
    .eq("user_id", auth.user.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  // Check whether each shop has a staff PIN set using a count/boolean check without pulling hash
  const shopIds = Array.from(new Set((memberships ?? []).map((m) => m.shop_id as string)));
  const pinSetMap = new Map<string, boolean>();
  if (shopIds.length > 0) {
    const { data: pinFlags } = await auth.supabase
      .from("shops")
      .select("id")
      .in("id", shopIds)
      .not("staff_pin_hash", "is", null);
    for (const row of pinFlags ?? []) {
      pinSetMap.set(row.id as string, true);
    }
  }

  const normalized = (memberships ?? [])
    .map((m) => {
      const shopRel = m.shops as
        | Record<string, unknown>
        | Array<Record<string, unknown>>
        | null;
      const safeShop = Array.isArray(shopRel) ? shopRel[0] : shopRel;
      if (!safeShop) return null;
      return {
        id: m.id,
        shop_id: m.shop_id,
        role: m.role,
        is_active: m.is_active,
        shop: {
          ...safeShop,
          has_staff_pin: Boolean(pinSetMap.get(m.shop_id as string)),
        },
      };
    })
    .filter(Boolean);

  return NextResponse.json({
    user: {
      id: auth.user.id,
      email: auth.user.email ?? null,
    },
    memberships: normalized,
  });
}
