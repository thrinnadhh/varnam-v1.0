import { NextResponse } from "next/server";
import { fetchPublicQrScan } from "@/lib/public-queries";
import { cacheKeys, checkRateLimit, TTL } from "@/lib/cache";
import { safeGet, safeSet } from "@/lib/redis";
import type { PublicQrScanResponse } from "@/types/database";

export async function GET(
  req: Request,
  context: { params: Promise<{ shortToken: string }> }
) {
  try {
    const ip =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      "unknown";
    const rl = await checkRateLimit({ bucket: "pub-qr", ip, limit: 120 });
    if (!rl.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const { shortToken } = await context.params;
    const key = cacheKeys.qrToken(shortToken);

    const cached = await safeGet<PublicQrScanResponse>(key);
    if (cached) {
      return NextResponse.json(cached, {
        headers: { "Cache-Control": "no-store", "X-Cache": "HIT" },
      });
    }

    const data = await fetchPublicQrScan(shortToken);
    if (data.state === "not_found") {
      return NextResponse.json(data, { status: 404 });
    }

    await safeSet(key, data, TTL.QR_TOKEN);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store", "X-Cache": "MISS" },
    });
  } catch (err) {
    console.error("GET /api/public/qr/[shortToken] error:", err);
    return NextResponse.json(
      { error: "Failed to resolve QR tag" },
      { status: 500 }
    );
  }
}
