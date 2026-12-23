import { NextResponse } from "next/server";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { createVaultPresignedDownloadUrl } from "@/lib/r2";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

export async function GET(
  req: Request,
  context: { params: Promise<{ fileId: string }> }
) {
  const guard = await requireVaultAccess(req);
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const { fileId } = await context.params;
  const inline = new URL(req.url).searchParams.get("inline") === "1";

  const admin = createAdminSupabaseClient();
  const { data: file, error } = await admin
    .from("vault_files")
    .select("id, folder_id, original_name, storage_key, mime_type")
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

  const downloadUrl = await createVaultPresignedDownloadUrl({
    key: file.storage_key as string,
    originalName: file.original_name as string,
    mimeType: file.mime_type as string,
    inline,
    expiresIn: 60,
  });

  return NextResponse.json({ downloadUrl });
}
