import { NextResponse } from "next/server";
import { requireStaffAccess } from "@/lib/auth-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const DEFAULT_PRESETS = [
  "Rack A1",
  "Rack A2",
  "Bridal Section",
  "Window Display",
  "Trial Room",
  "Godown - Shelf 1",
];

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, "inventory:intake");
  if (!guard.ok) return guard.response;

  const admin = createAdminSupabaseClient();
  const { data } = await admin
    .from("shops")
    .select("storage_location_presets")
    .eq("id", guard.access.shopId)
    .maybeSingle();

  const presets = Array.isArray(data?.storage_location_presets)
    ? (data.storage_location_presets as string[])
    : DEFAULT_PRESETS;

  return NextResponse.json({ presets });
}
