import { NextResponse } from "next/server";
import { requirePlatformSuperAdmin } from "@/lib/super-admin-guard";

export async function GET(req: Request) {
  const guard = await requirePlatformSuperAdmin();
  if (!guard.ok) return guard.response;

  const url = new URL(req.url);
  const category = url.searchParams.get("category");
  const status = url.searchParams.get("status");
  const role = url.searchParams.get("role");

  let query = guard.admin
    .from("platform_feedback_tickets")
    .select("*, shops(shop_code, name, city)")
    .order("created_at", { ascending: false })
    .limit(100);

  if (category && category !== "all") query = query.eq("category", category);
  if (status && status !== "all") query = query.eq("status", status);
  if (role && role !== "all") query = query.eq("submitted_by_role", role);

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });

  return NextResponse.json({ tickets: data ?? [] });
}
