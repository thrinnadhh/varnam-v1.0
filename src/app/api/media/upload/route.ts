import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { buildMediaKey, createPresignedUploadUrl, uploadBufferToR2 } from "@/lib/r2";
import { MAX_IMAGE_UPLOAD_BYTES, validateImageMagicBytes } from "@/lib/media/constants";
import { requireActiveSubscription, type ShopSubscriptionSnapshot } from "@/lib/subscription-guard";
import { safeGet, safeIncrWithTtl } from "@/lib/redis";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const ALLOWED_MIMES = new Set(["image/webp", "image/jpeg", "image/png"]);
const UNLINKED_UPLOAD_TTL_SEC = 86_400; // 24h rolling window for unlinked uploads

function unlinkedCounterKey(shopId: string): string {
  return `media:unlinked:${shopId}`;
}

function hasValidImageSignature(bytes: Uint8Array, declaredMime: string): boolean {
  if (declaredMime === "image/png") {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  return validateImageMagicBytes(bytes, declaredMime);
}

async function checkPhotoQuota(
  admin: ReturnType<typeof createAdminSupabaseClient>,
  shopId: string,
  subscription: ShopSubscriptionSnapshot,
  variantId?: string | null
): Promise<NextResponse | null> {
  const maxTotalPhotos = Math.max(
    1,
    subscription.max_active_dresses * subscription.max_photos_per_dress
  );

  const [{ count: shopLinkedCount }, unlinkedRaw] = await Promise.all([
    admin
      .from("variant_photos")
      .select("id", { count: "exact", head: true })
      .eq("shop_id", shopId),
    safeGet<number>(unlinkedCounterKey(shopId)),
  ]);

  const unlinkedCount = Number.isFinite(Number(unlinkedRaw)) ? Math.max(0, Number(unlinkedRaw)) : 0;
  const effectiveShopPhotos = (shopLinkedCount ?? 0) + unlinkedCount;

  if (effectiveShopPhotos >= maxTotalPhotos) {
    return NextResponse.json(
      {
        error: {
          code: "QUOTA_SHOP_PHOTOS_EXCEEDED",
          message: `Shop photo quota reached (${effectiveShopPhotos} / ${maxTotalPhotos}). Upgrade your plan or remove unused photos.`,
        },
      },
      { status: 403 }
    );
  }

  if (variantId) {
    const { data: ownVariant } = await admin
      .from("design_variants")
      .select("id")
      .eq("id", variantId)
      .eq("shop_id", shopId)
      .maybeSingle();
    if (!ownVariant) {
      return NextResponse.json(
        { error: "Variant not found in this shop." },
        { status: 404 }
      );
    }

    const { count: variantCount } = await admin
      .from("variant_photos")
      .select("id", { count: "exact", head: true })
      .eq("variant_id", variantId)
      .eq("shop_id", shopId);

    if ((variantCount ?? 0) >= subscription.max_photos_per_dress) {
      return NextResponse.json(
        {
          error: {
            code: "QUOTA_PHOTO_PER_DRESS_EXCEEDED",
            message: `Photo limit reached (${variantCount ?? 0} / ${subscription.max_photos_per_dress}). Upgrade your plan for more photos per dress.`,
          },
        },
        { status: 403 }
      );
    }
  }

  return null;
}

export async function POST(req: Request) {
  const auth = await getStaffContext(req, "inventory:intake");
  if (!auth.ok) return auth.response;

  // 1. Subscription writable guard
  const subCheck = await requireActiveSubscription(auth.ctx.shopId);
  if (!subCheck.ok) return subCheck.response;

  const contentType = req.headers.get("content-type") || "";

  try {
    // Multipart direct upload (WebP blob from client compressor)
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      const variantId = formData.get("variant_id");

      if (!(file instanceof File)) {
        return NextResponse.json({ error: "Missing 'file' field" }, { status: 400 });
      }
      const mime = file.type || "image/webp";
      if (!ALLOWED_MIMES.has(mime)) {
        return NextResponse.json(
          { error: "Only image/webp (preferred), image/jpeg, or image/png uploads are allowed." },
          { status: 400 }
        );
      }
      if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "Compressed image exceeds the 1.5 MB server upload limit." },
          { status: 400 }
        );
      }

      const admin = createAdminSupabaseClient();
      const targetVariantId = typeof variantId === "string" && variantId ? variantId : null;
      const quotaErr = await checkPhotoQuota(admin, auth.ctx.shopId, subCheck.subscription, targetVariantId);
      if (quotaErr) return quotaErr;

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (!hasValidImageSignature(new Uint8Array(arrayBuffer), mime)) {
        return NextResponse.json(
          {
            error: {
              code: "INVALID_IMAGE_SIGNATURE",
              message: "Uploaded file contents do not match declared WebP/JPEG/PNG image format.",
            },
          },
          { status: 400 }
        );
      }
      const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
      const key = buildMediaKey(auth.ctx.shopCode, ext);
      const url = await uploadBufferToR2(key, buffer, mime);

      if (targetVariantId) {
        await admin.from("variant_photos").insert({
          shop_id: auth.ctx.shopId,
          variant_id: targetVariantId,
          r2_key: key,
          url,
          file_size_bytes: file.size,
          mime_type: mime,
          uploaded_by: auth.ctx.userId,
        });
      } else {
        await safeIncrWithTtl(unlinkedCounterKey(auth.ctx.shopId), UNLINKED_UPLOAD_TTL_SEC);
      }

      return NextResponse.json({
        url,
        key,
        file_size_bytes: file.size,
        mime_type: mime,
      });
    }

    // JSON request for a presigned PUT URL (strict contentType + contentLength binding)
    const body = (await req.json().catch(() => ({}))) as {
      contentType?: string;
      contentLength?: number;
      variant_id?: string;
    };
    const mime = body.contentType || "";
    if (!ALLOWED_MIMES.has(mime)) {
      return NextResponse.json(
        { error: "Unsupported contentType. Use image/webp, image/jpeg, or image/png." },
        { status: 400 }
      );
    }
    if (
      typeof body.contentLength !== "number" ||
      !Number.isFinite(body.contentLength) ||
      body.contentLength <= 0 ||
      body.contentLength > MAX_IMAGE_UPLOAD_BYTES
    ) {
      return NextResponse.json(
        { error: "contentLength must be between 1 byte and 1.5 MB (1572864 bytes)." },
        { status: 400 }
      );
    }

    // Verify shop-wide & per-dress photo quotas BEFORE signing R2 URL
    const admin = createAdminSupabaseClient();
    const targetVariantId = body.variant_id || null;
    const quotaErr = await checkPhotoQuota(admin, auth.ctx.shopId, subCheck.subscription, targetVariantId);
    if (quotaErr) return quotaErr;

    const ext = mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
    const key = buildMediaKey(auth.ctx.shopCode, ext);
    const presigned = await createPresignedUploadUrl(key, mime, 300, body.contentLength);

    if (!targetVariantId) {
      await safeIncrWithTtl(unlinkedCounterKey(auth.ctx.shopId), UNLINKED_UPLOAD_TTL_SEC);
    }

    return NextResponse.json(presigned);
  } catch (err) {
    console.error("POST /api/media/upload error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 }
    );
  }
}
