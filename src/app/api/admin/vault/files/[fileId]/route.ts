import { NextResponse } from "next/server";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { deleteFromR2 } from "@/lib/r2";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function DELETE(
  req: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { fileId } = await context.params;
  const admin = createAdminSupabaseClient();

  const { data: file, error } = await admin
    .from("vault_files")
    .select("id, folder_id, original_name, storage_key")
    .eq("id", fileId)
    .eq("shop_id", access.shopId)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!file) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "File not found." } },
      { status: 404 }
    );
  }

  if (file.folder_id) {
    const chk = await checkFolderAccess(admin, access.shopId, file.folder_id as string, access.role);
    if (!chk.ok) {
      return NextResponse.json(
        { error: { code: "OWNER_ONLY_FOLDER", message: chk.message } },
        { status: chk.status }
      );
    }
  }

  await deleteFromR2(file.storage_key as string).catch(() => {});

  const { error: delErr } = await admin
    .from("vault_files")
    .delete()
    .eq("id", fileId)
    .eq("shop_id", access.shopId);

  if (delErr) {
    return NextResponse.json({ error: { code: "DELETE_FAILED", message: delErr.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "vault_file_deleted",
    entityType: "vault_file",
    entityId: fileId,
    after: { original_name: file.original_name },
    summary: `Deleted "${file.original_name}" from Vault`,
  });

  return NextResponse.json({ ok: true });
}
