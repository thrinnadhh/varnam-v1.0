import { NextResponse } from "next/server";
import { z } from "zod";
import { requireVaultAccess, checkFolderAccess } from "@/lib/vault/guard";
import {
  buildVaultStorageKey,
  createVaultPresignedUploadUrl,
  isAllowedVaultFile,
  VAULT_MAX_BYTES,
} from "@/lib/r2";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const presignSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(120),
  sizeBytes: z.number().int().positive().max(VAULT_MAX_BYTES, "File size must be 10 MB or less."),
  folderId: z.string().uuid().nullable().optional(),
});

export async function POST(req: Request) {
  const guard = await requireVaultAccess(req, { requireWrite: true });
  if (!guard.ok) return guard.response;

  const { access } = guard;
  const parsed = presignSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_FILE", message: parsed.error.issues[0]?.message || "Invalid file metadata." } },
      { status: 400 }
    );
  }

  const { filename, mimeType, sizeBytes, folderId = null } = parsed.data;
  if (!isAllowedVaultFile(filename, mimeType)) {
    return NextResponse.json(
      {
        error: {
          code: "UNSUPPORTED_FILE_TYPE",
          message: "Allowed types: PDF, JPEG, PNG, WebP, CSV, XLSX, DOCX, TXT.",
        },
      },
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

  try {
    const storageKey = buildVaultStorageKey(access.shopId, folderId, filename);
    const signed = await createVaultPresignedUploadUrl({
      key: storageKey,
      contentType: mimeType,
      contentLength: sizeBytes,
    });
    return NextResponse.json({
      uploadUrl: signed.uploadUrl,
      storageKey: signed.key,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: {
          code: "R2_PRESIGN_FAILED",
          message: err instanceof Error ? err.message : "Failed to prepare upload URL.",
        },
      },
      { status: 500 }
    );
  }
}
