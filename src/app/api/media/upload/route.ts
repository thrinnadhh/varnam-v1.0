import { NextResponse } from "next/server";
import { getStaffContext } from "@/lib/auth";
import { buildMediaKey, createPresignedUploadUrl, uploadBufferToR2 } from "@/lib/r2";
import { MAX_IMAGE_UPLOAD_BYTES, validateImageMagicBytes } from "@/lib/media/constants";
import { requireActiveSubscription } from "@/lib/subscription-guard";
import { createAdminSupabaseClient } from "@/lib/supabase/admin";

const ALLOWED_MIMES = new Set(["image/webp", "image/jpeg"]);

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
          { error: "Only image/webp (preferred) or image/jpeg uploads are allowed." },
          { status: 400 }
        );
      }
      if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
        return NextResponse.json(
          { error: "Compressed image exceeds the 1.5 MB server upload limit." },
          { status: 400 }
        );
      }

      if (typeof variantId === "string" && variantId) {
        const admin = createAdminSupabaseClient();
        const { data: ownVariant } = await admin
          .from("design_variants")
          .select("id")
          .eq("id", variantId)
          .eq("shop_id", auth.ctx.shopId)
          .maybeSingle();
        if (!ownVariant) {
          return NextResponse.json(
            { error: "Variant not found in this shop." },
            { status: 404 }
          );
        }

        if (subCheck.subscription) {
          const { count } = await admin
            .from("variant_photos")
            .select("id", { count: "exact", head: true })
            .eq("variant_id", variantId)
            .eq("shop_id", auth.ctx.shopId);
          if ((count ?? 0) >= subCheck.subscription.max_photos_per_dress) {
            return NextResponse.json(
              {
                error: {
                  code: "QUOTA_PHOTO_PER_DRESS_EXCEEDED",
                  message: `Photo limit reached (${count ?? 0} / ${subCheck.subscription.max_photos_per_dress}). Upgrade your plan for more photos per dress.`,
                },
              },
              { status: 403 }
            );
          }
        }
      }

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      if (!validateImageMagicBytes(new Uint8Array(arrayBuffer), mime)) {
        return NextResponse.json(
          {
            error: {
              code: "INVALID_IMAGE_SIGNATURE",
              message: "Uploaded file contents do not match declared WebP/JPEG image format.",
            },
          },
          { status: 400 }
        );
      }
      const ext = mime === "image/jpeg" ? "jpg" : "webp";
      const key = buildMediaKey(auth.ctx.shopCode, ext);
      const url = await uploadBufferToR2(key, buffer, mime);

      if (typeof variantId === "string" && variantId) {
        const admin = createAdminSupabaseClient();
        await admin.from("variant_photos").insert({
          shop_id: auth.ctx.shopId,
          variant_id: variantId,
          r2_key: key,
          url,
          file_size_bytes: file.size,
          mime_type: mime,
          uploaded_by: auth.ctx.userId,
        });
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
        { error: "Unsupported contentType. Use image/webp or image/jpeg." },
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

    // Verify variant_id ownership & photo-per-dress quota BEFORE signing R2 URL
    if (body.variant_id) {
      const admin = createAdminSupabaseClient();
      const { data: ownVariant } = await admin
        .from("design_variants")
        .select("id")
        .eq("id", body.variant_id)
        .eq("shop_id", auth.ctx.shopId)
        .maybeSingle();
      if (!ownVariant) {
        return NextResponse.json(
          { error: "Variant not found in this shop." },
          { status: 404 }
        );
      }

      if (subCheck.subscription) {
        const { count } = await admin
          .from("variant_photos")
          .select("id", { count: "exact", head: true })
          .eq("variant_id", body.variant_id)
          .eq("shop_id", auth.ctx.shopId);

        if ((count ?? 0) >= subCheck.subscription.max_photos_per_dress) {
          return NextResponse.json(
            {
              error: {
                code: "QUOTA_PHOTO_PER_DRESS_EXCEEDED",
                message: `Photo limit reached (${count ?? 0} / ${subCheck.subscription.max_photos_per_dress}).`,
              },
            },
            { status: 403 }
          );
        }
      }
    }

    const ext = mime === "image/jpeg" ? "jpg" : "webp";
    const key = buildMediaKey(auth.ctx.shopCode, ext);
    const presigned = await createPresignedUploadUrl(key, mime, 300, body.contentLength);

    return NextResponse.json(presigned);
  } catch (err) {
    console.error("POST /api/media/upload error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 }
    );
  }
}
