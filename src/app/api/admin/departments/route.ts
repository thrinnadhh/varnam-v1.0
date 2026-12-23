import { NextResponse } from "next/server";
import { z } from "zod";
import { requireStaffAccess } from "@/lib/auth-guard";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { STARTER_DEPARTMENTS } from "@/lib/departments/constants";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const colorEnum = z.enum(["indigo", "gold", "emerald", "coral", "sand"]);

const createSchema = z.union([
  z.object({ seedDefaults: z.literal(true) }),
  z.object({
    seedDefaults: z.literal(false).optional(),
    name: z.string().trim().min(1, "Department name is required").max(80),
    description: z.string().trim().max(240).nullable().optional(),
    branchId: z.string().uuid().nullable().optional(),
    colorToken: colorEnum.optional().default("indigo"),
  }),
]);

export async function GET(req: Request) {
  const guard = await requireStaffAccess(req, ["staff:manage_branch", "staff:manage_admins"]);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner" && access.role !== "admin") {
    return NextResponse.json(
      { error: { code: "FORBIDDEN", message: "Departments are visible to Owners and Admins only." } },
      { status: 403 }
    );
  }

  const admin = createAdminSupabaseClient();

  let deptQuery = admin
    .from("shop_departments")
    .select("id, shop_id, branch_id, name, description, color_token, is_active, created_at, updated_at")
    .eq("shop_id", access.shopId)
    .order("name", { ascending: true });

  if (access.role === "admin") {
    deptQuery = deptQuery.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
  }

  let memQuery = admin
    .from("shop_members")
    .select("id, department_id, branch_id, is_active")
    .eq("shop_id", access.shopId);

  if (access.role === "admin") {
    memQuery = memQuery.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
  }

  let rosterQuery = admin
    .from("department_staff")
    .select("id, department_id, branch_id, status")
    .eq("shop_id", access.shopId);

  if (access.role === "admin") {
    rosterQuery = rosterQuery.or(`branch_id.eq.${access.branchId},branch_id.is.null`);
  }

  const [{ data: depts, error }, { data: members }, { data: roster }] = await Promise.all([
    deptQuery,
    memQuery,
    rosterQuery,
  ]);

  if (error) {
    return NextResponse.json({ error: { code: "DB_ERROR", message: error.message } }, { status: 400 });
  }

  const appCounts = new Map<string, number>();
  for (const m of members ?? []) {
    if (m.department_id) {
      appCounts.set(m.department_id as string, (appCounts.get(m.department_id as string) ?? 0) + 1);
    }
  }
  const rosterCounts = new Map<string, number>();
  for (const r of roster ?? []) {
    if (r.department_id) {
      rosterCounts.set(r.department_id as string, (rosterCounts.get(r.department_id as string) ?? 0) + 1);
    }
  }

  return NextResponse.json({
    role: access.role,
    departments: (depts ?? []).map((d) => ({
      ...d,
      appStaffCount: appCounts.get(d.id as string) ?? 0,
      rosterStaffCount: rosterCounts.get(d.id as string) ?? 0,
    })),
  });
}

export async function POST(req: Request) {
  const guard = await requireStaffAccess(req, "staff:manage_admins");
  if (!guard.ok) return guard.response;

  const { access } = guard;
  if (access.role !== "owner") {
    return NextResponse.json(
      { error: { code: "OWNER_ONLY_ACTION", message: "Only the Shop Owner can create departments." } },
      { status: 403 }
    );
  }

  const subCheck = await requireActiveSubscription(access.shopId);
  if (!subCheck.ok) return subCheck.response;

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid payload." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();

  if (parsed.data.seedDefaults) {
    const { data: existing } = await admin
      .from("shop_departments")
      .select("name")
      .eq("shop_id", access.shopId);
    const existingNames = new Set((existing ?? []).map((r) => String(r.name).trim().toLowerCase()));
    const toInsert = STARTER_DEPARTMENTS.filter((d) => !existingNames.has(d.name.toLowerCase())).map(
      (d) => ({
        shop_id: access.shopId,
        branch_id: null,
        name: d.name,
        description: d.description,
        color_token: d.color_token,
        created_by: access.user.id,
      })
    );

    if (toInsert.length > 0) {
      const { error: insErr } = await admin.from("shop_departments").insert(toInsert);
      if (insErr) {
        return NextResponse.json({ error: { code: "SEED_FAILED", message: insErr.message } }, { status: 400 });
      }
      await recordAuditLog({
        shopId: access.shopId,
        branchId: access.branchId,
        actorUserId: access.user.id,
        actorRole: access.role,
        action: "department_created",
        entityType: "shop_department",
        after: { seeded_count: toInsert.length, names: toInsert.map((d) => d.name) },
        summary: `Seeded ${toInsert.length} starter department(s)`,
      });
    }

    return NextResponse.json({ ok: true, created_count: toInsert.length }, { status: 201 });
  }

  const { data: created, error } = await admin
    .from("shop_departments")
    .insert({
      shop_id: access.shopId,
      branch_id: parsed.data.branchId ?? null,
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      color_token: parsed.data.colorToken,
      created_by: access.user.id,
    })
    .select("id, shop_id, branch_id, name, description, color_token, is_active, created_at, updated_at")
    .single();

  if (error) {
    const isDup = error.code === "23505";
    return NextResponse.json(
      {
        error: {
          code: isDup ? "DUPLICATE_DEPARTMENT" : "CREATE_FAILED",
          message: isDup ? "A department with this name already exists." : error.message,
        },
      },
      { status: isDup ? 409 : 400 }
    );
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "department_created",
    entityType: "shop_department",
    entityId: created.id as string,
    after: { name: created.name, color_token: created.color_token, branch_id: created.branch_id },
    summary: `Created department "${created.name}"`,
  });

  return NextResponse.json({ department: created }, { status: 201 });
}
