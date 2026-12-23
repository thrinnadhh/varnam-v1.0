import { NextResponse } from "next/server";
import { z } from "zod";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import { headR2Object, isAllowedVaultFile, VAULT_MAX_BYTES } from "@/lib/r2";
import { recordAuditLog } from "@/lib/audit/logger";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const finalizeSchema = z.object({
  storageKey: z.string().trim().min(10).max(500),
  originalName: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().positive().max(VAULT_MAX_BYTES),
  folderId: z.string().uuid().nullable().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
});

export async function POST(req: Request) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = finalizeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_PAYLOAD", message: parsed.error.issues[0]?.message || "Invalid file metadata." } },
      { status: 400 }
    );
  }

  const { storageKey, originalName, mimeType, sizeBytes, folderId = null, notes = null } = parsed.data;
  const expectedPrefix = `vault/${access.shopId}/`;
  if (!storageKey.startsWith(expectedPrefix) || storageKey.includes("..")) {
    return NextResponse.json(
      { error: { code: "INVALID_STORAGE_KEY", message: "Storage key does not belong to this boutique." } },
      { status: 403 }
    );
  }

  if (!isAllowedVaultFile(originalName, mimeType)) {
    return NextResponse.json(
      { error: { code: "UNSUPPORTED_FILE_TYPE", message: "Unsupported file type." } },
      { status: 400 }
    );
  }

  const admin = createAdminSupabaseClient();
  if (folderId) {
    const chk = await checkFolderAccess(admin, access.shopId, folderId, access.role);
    if (!chk.ok) {
      return NextResponse.json(
        { error: { code: "FOLDER_ACCESS_DENIED", message: chk.message } },
        { status: chk.status }
      );
    }
  }

  const head = await headR2Object(storageKey);
  if (!head.exists) {
    return NextResponse.json(
      { error: { code: "UPLOAD_NOT_FOUND", message: "Uploaded file was not found in private storage." } },
      { status: 400 }
    );
  }

  const verifiedSize = head.contentLength && head.contentLength > 0 ? head.contentLength : sizeBytes;
  if (verifiedSize > VAULT_MAX_BYTES) {
    return NextResponse.json(
      { error: { code: "FILE_TOO_LARGE", message: "File exceeds 10 MB limit." } },
      { status: 400 }
    );
  }

  const { data, error } = await admin
    .from("vault_files")
    .insert({
      shop_id: access.shopId,
      folder_id: folderId,
      original_name: originalName,
      storage_key: storageKey,
      mime_type: mimeType,
      size_bytes: verifiedSize,
      notes,
      uploaded_by: access.user.id,
    })
    .select("id, folder_id, original_name, mime_type, size_bytes, notes, uploaded_by, created_at")
    .single();

  if (error) {
    return NextResponse.json({ error: { code: "SAVE_FAILED", message: error.message } }, { status: 400 });
  }

  await recordAuditLog({
    shopId: access.shopId,
    branchId: access.branchId,
    actorUserId: access.user.id,
    actorRole: access.role,
    action: "vault_file_uploaded",
    entityType: "vault_file",
    entityId: data.id as string,
    after: { original_name: originalName, size_bytes: verifiedSize, folder_id: folderId },
    summary: `Uploaded "${originalName}" to Vault`,
  });

  return NextResponse.json({ file: data }, { status: 201 });
}
