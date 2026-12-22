import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

export async function GET(
  _req: Request,
  context: { params: Promise<{ shopId: string }> }
) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { shopId } = await context.params;
  const { data, error } = await guard.admin
    .from("subscription_events")
    .select("*")
    .eq("shop_id", shopId)
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ events: data ?? [] });
}
