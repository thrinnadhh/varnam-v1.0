import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import crypto from "crypto";
import { MAX_IMAGE_UPLOAD_BYTES } from "@/lib/media/constants";

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const bucket = process.env.R2_BUCKET_NAME;
  const publicBase = (process.env.NEXT_PUBLIC_MEDIA_BASE_URL || "").replace(/\/+$/, "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    return null;
  }

  return { accountId, accessKeyId, secretAccessKey, bucket, publicBase };
}

export function getR2Client(): { client: S3Client; bucket: string; publicBase: string } | null {
  const cfg = getR2Config();
  if (!cfg) return null;

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
    },
  });

  return { client, bucket: cfg.bucket, publicBase: cfg.publicBase };
}

export function buildMediaKey(shopCode: string, ext = "webp"): string {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(6).toString("hex");
  return `shops/${shopCode.toUpperCase()}/${datePart}/${rand}.${ext}`;
}

export async function uploadBufferToR2(
  key: string,
  buffer: Buffer,
  contentType = "image/webp"
): Promise<string> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }

  await r2.client.send(
    new PutObjectCommand({
      Bucket: r2.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
      CacheControl: "public, max-age=31536000, immutable",
    })
  );

  return r2.publicBase ? `${r2.publicBase}/${key}` : `/${key}`;
}

const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
};
const MAX_UPLOAD_BYTES = MAX_IMAGE_UPLOAD_BYTES; // 1.5 MB (aligned with /api/media/upload)

export async function createVariantUploadUrl(params: {
  shopId: string;
  contentType: string;
  contentLength?: number;
}): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  const ext = ALLOWED_CONTENT_TYPES[params.contentType];
  if (!ext) {
    throw new Error("Unsupported image type. Use WebP, JPEG, or PNG.");
  }
  if (params.contentLength !== undefined && params.contentLength > MAX_UPLOAD_BYTES) {
    throw new Error("Image exceeds 1.5 MB upload limit.");
  }
  const key = `shops/${params.shopId}/variants/${crypto.randomUUID()}.${ext}`;
  return createPresignedUploadUrl(key, params.contentType, 300, params.contentLength);
}

export async function createPresignedUploadUrl(
  key: string,
  contentType = "image/webp",
  expiresIn = 300,
  contentLength?: number
): Promise<{ uploadUrl: string; publicUrl: string; key: string }> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }

  if (
    contentLength !== undefined &&
    (!Number.isFinite(contentLength) || contentLength <= 0 || contentLength > MAX_UPLOAD_BYTES)
  ) {
    throw new Error("Invalid ContentLength for presigned upload.");
  }

  const command = new PutObjectCommand({
    Bucket: r2.bucket,
    Key: key,
    ContentType: contentType,
    ...(contentLength !== undefined ? { ContentLength: contentLength } : {}),
    CacheControl: "public, max-age=31536000, immutable",
  });

  const uploadUrl = await getSignedUrl(r2.client, command, {
    expiresIn,
    signableHeaders: contentLength !== undefined ? new Set(["content-length", "content-type"]) : undefined,
  });
  const publicUrl = r2.publicBase ? `${r2.publicBase}/${key}` : `/${key}`;
  return { uploadUrl, publicUrl, key };
}

// ---------- Private Vault Storage Helpers (Never served via public URL) ----------

export const VAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB

export const VAULT_ALLOWED_MIME_TO_EXT: Record<string, string[]> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "text/csv": ["csv"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "text/plain": ["txt"],
};

export const VAULT_INLINE_SAFE_MIMES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export function sanitizeVaultFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || "document";
  return base
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 120) || "document";
}

export function isAllowedVaultFile(filename: string, mimeType: string): boolean {
  const allowedExts = VAULT_ALLOWED_MIME_TO_EXT[mimeType.toLowerCase()];
  if (!allowedExts) return false;
  const ext = filename.toLowerCase().split(".").pop() || "";
  return allowedExts.includes(ext);
}

export function buildVaultStorageKey(
  shopId: string,
  folderId: string | null,
  originalName: string
): string {
  const safeName = sanitizeVaultFilename(originalName);
  const folderSeg = folderId || "root";
  return `vault/${shopId}/${folderSeg}/${crypto.randomUUID()}-${safeName}`;
}

export async function createVaultPresignedUploadUrl(params: {
  key: string;
  contentType: string;
  contentLength: number;
  expiresIn?: number;
}): Promise<{ uploadUrl: string; key: string }> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }
  if (
    !Number.isFinite(params.contentLength) ||
    params.contentLength <= 0 ||
    params.contentLength > VAULT_MAX_BYTES
  ) {
    throw new Error("Vault file exceeds 10 MB limit.");
  }

  const command = new PutObjectCommand({
    Bucket: r2.bucket,
    Key: params.key,
    ContentType: params.contentType,
    ContentLength: params.contentLength,
    CacheControl: "private, no-store",
  });

  const uploadUrl = await getSignedUrl(r2.client, command, {
    expiresIn: params.expiresIn ?? 300,
    signableHeaders: new Set(["content-length", "content-type"]),
  });
  return { uploadUrl, key: params.key };
}

export async function createVaultPresignedDownloadUrl(params: {
  key: string;
  originalName: string;
  mimeType: string;
  inline?: boolean;
  expiresIn?: number;
}): Promise<string> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }
  const safeName = sanitizeVaultFilename(params.originalName);
  const useInline = Boolean(params.inline && VAULT_INLINE_SAFE_MIMES.has(params.mimeType));
  const command = new GetObjectCommand({
    Bucket: r2.bucket,
    Key: params.key,
    ResponseContentType: params.mimeType,
    ResponseContentDisposition: `${useInline ? "inline" : "attachment"}; filename="${safeName}"`,
  });
  return getSignedUrl(r2.client, command, { expiresIn: params.expiresIn ?? 60 });
}

export async function headR2Object(
  key: string
): Promise<{ exists: boolean; contentLength?: number; contentType?: string }> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }
  try {
    const res = await r2.client.send(
      new HeadObjectCommand({ Bucket: r2.bucket, Key: key })
    );
    return {
      exists: true,
      contentLength: res.ContentLength,
      contentType: res.ContentType,
    };
  } catch {
    return { exists: false };
  }
}

export async function deleteFromR2(key: string): Promise<void> {
  const r2 = getR2Client();
  if (!r2) {
    throw new Error("Cloudflare R2 is not configured. Check R2_* environment variables.");
  }
  await r2.client.send(new DeleteObjectCommand({ Bucket: r2.bucket, Key: key }));
}
