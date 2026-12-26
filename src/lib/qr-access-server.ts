import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";
import type { QrViewerContext } from "@/lib/qr-access";

/**
 * Resolves an optional authenticated viewer for public QR endpoints (`/api/public/qr/*`, `/api/public/variants/*`).
 * Returns `null` cleanly for unauthenticated walk-in customers (never throws or fails the request).
 */
export async function getOptionalQrViewer(): Promise<QrViewerContext | null> {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;

    const admin = createAdminSupabaseClient();
    const { data: member } = await admin
      .from("shop_members")
      .select("shop_id, role, is_active, shops(shop_code)")
      .eq("user_id", user.id)
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (!member || !member.is_active) return null;
    const shopRel = member.shops as { shop_code?: string } | Array<{ shop_code?: string }> | null;
    const shopCode = Array.isArray(shopRel) ? shopRel[0]?.shop_code : shopRel?.shop_code;

    return {
      userId: user.id,
      shopId: member.shop_id as string,
      shopCode: shopCode ?? null,
      role: member.role as string,
      isActive: true,
    };
  } catch {
    return null;
  }
}
