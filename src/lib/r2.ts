import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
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
