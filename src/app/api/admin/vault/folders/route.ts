import { NextResponse } from "next/server";
import { z } from "zod";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const createFolderSchema = z.object({
  name: z.string().trim().min(1, "Folder name is required").max(100),
  parentId: z.string().uuid().nullable().optional(),
  ownerOnly: z.boolean().optional(),
});

export async function POST(req: Request) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = createFolderSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid folder name" } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const parentId = parsed.data.parentId ?? null;
  if (parentId) {
    const chk = await checkFolderAccess(admin, access.shopId, parentId, access.role);
    if (!chk.ok) {
      return NextResponse.json(
        { error: { code: "FOLDER_ACCESS_DENIED", message: chk.message } },
        { status: chk.status }
      );
    }
  }

  const ownerOnly = access.role === "owner" ? Boolean(parsed.data.ownerOnly) : false;

  const { data, error } = await admin
    .from("vault_folders")
    .insert({
      shop_id: access.shopId,
      parent_id: parentId,
      name: parsed.data.name,
      owner_only: ownerOnly,
      created_by: access.user.id,
    })
    .select("id, parent_id, name, owner_only, created_by, created_at, updated_at")
    .single();

  if (error) {
    const isDup = error.code === "23505";
    return NextResponse.json(
      {
        error: {
          code: isDup ? "DUPLICATE_FOLDER" : "CREATE_FAILED",
          message: isDup ? "A folder with that name already exists here." : error.message,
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
    action: "vault_folder_created",
    entityType: "vault_folder",
    entityId: data.id as string,
    after: { name: data.name, owner_only: data.owner_only, parent_id: data.parent_id },
  });

  return NextResponse.json({ folder: data }, { status: 201 });
}
