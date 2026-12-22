import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

export async function GET() {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const { data, error } = await guard.admin
    .from("subscription_plans")
    .select("*")
    .order("price_inr_monthly", { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ plans: data ?? [] });
}
