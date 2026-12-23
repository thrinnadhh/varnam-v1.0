import { NextResponse } from "next/server";
import { z } from "zod";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { deleteFromR2 } from "@/lib/r2";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const patchSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  ownerOnly: z.boolean().optional(),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ folderId: string }> }
) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { folderId } = await context.params;
  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid update" } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  const chk = await checkFolderAccess(admin, access.shopId, folderId, access.role);
  if (!chk.ok) {
    return NextResponse.json(
      { error: { code: "FOLDER_ACCESS_DENIED", message: chk.message } },
      { status: chk.status }
    );
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.name !== undefined) patch.name = parsed.data.name;
  if (parsed.data.ownerOnly !== undefined) {
    if (access.role !== "owner") {
      return NextResponse.json(
        { error: { code: "OWNER_ONLY_SETTING", message: "Only the Shop Owner can change Owner Only visibility." } },
        { status: 403 }
      );
    }
    patch.owner_only = parsed.data.ownerOnly;
  }

  const { data, error } = await admin
    .from("vault_folders")
    .update(patch)
    .eq("id", folderId)
    .eq("shop_id", access.shopId)
    .select("id, parent_id, name, owner_only, created_by, created_at, updated_at")
    .single();

  if (error) {
    const isDup = error.code === "23505";
    return NextResponse.json(
      { error: { code: isDup ? "DUPLICATE_FOLDER" : "UPDATE_FAILED", message: isDup ? "A folder with that name already exists here." : error.message } },
      { status: isDup ? 409 : 400 }
    );
  }

  return NextResponse.json({ folder: data });
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ folderId: string }> }
) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { folderId } = await context.params;
  const admin = createAdminSupabaseClient();

  const chk = await checkFolderAccess(admin, access.shopId, folderId, access.role);
  if (!chk.ok) {
    return NextResponse.json(
      { error: { code: "FOLDER_ACCESS_DENIED", message: chk.message } },
      { status: chk.status }
    );
  }

  // Collect all nested descendant folder IDs for R2 cleanup
  const { data: allFolders } = await admin
    .from("vault_folders")
    .select("id, parent_id, owner_only")
    .eq("shop_id", access.shopId);

  const toDelete = new Set<string>([folderId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of allFolders ?? []) {
      const id = f.id as string;
      const pid = f.parent_id as string | null;
      if (pid && toDelete.has(pid) && !toDelete.has(id)) {
        if (f.owner_only && access.role !== "owner") {
          return NextResponse.json(
            { error: { code: "OWNER_ONLY_FOLDER", message: "Cannot delete folder containing Owner Only subfolders." } },
            { status: 403 }
          );
        }
        toDelete.add(id);
        changed = true;
      }
    }
  }

  const { data: nestedFiles } = await admin
    .from("vault_files")
    .select("storage_key")
    .eq("shop_id", access.shopId)
    .in("folder_id", Array.from(toDelete));

  await Promise.allSettled(
    (nestedFiles ?? []).map((f) => deleteFromR2(f.storage_key as string))
  );

  const { error: delErr } = await admin
    .from("vault_folders")
    .delete()
    .eq("id", folderId)
    .eq("shop_id", access.shopId);

  if (delErr) {
    return NextResponse.json({ error: { code: "DELETE_FAILED", message: delErr.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "vault_folder_deleted",
    entityType: "vault_folder",
    entityId: folderId,
    after: { deleted_files: (nestedFiles ?? []).length, deleted_folders: toDelete.size },
  });

  return NextResponse.json({ ok: true, deleted_files: (nestedFiles ?? []).length });
}
