import { NextResponse } from "next/server";
import { getClientIp } from "@/lib/auth-guard";
import { fetchPublicQrScan } from "@/lib/public-queries";
import { getOptionalQrViewer } from "@/lib/qr-access-server";
import { checkRateLimit } from "@/lib/cache";

export async function GET(
  req: Request,
  context: { params: Promise<{ shortToken: string }> }
) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({ bucket: "pub-qr", ip, limit: 120 });
    if (!rl.allowed) {
      return NextResponse.json({ error: "Rate limit exceeded" }, { status: 429 });
    }

    const { shortToken } = await context.params;
    const viewer = await getOptionalQrViewer();
    const data = await fetchPublicQrScan(shortToken, viewer);
    if (data.state === "not_found") {
      return NextResponse.json(data, { status: 404, headers: { "Cache-Control": "no-store" } });
    }

    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "no-store",
        Vary: "Cookie",
      },
    });
  } catch (err) {
    console.error("GET /api/public/qr/[shortToken] error:", err);
    return NextResponse.json(
      { error: "Failed to resolve QR tag" },
      { status: 500 }
    );
  }
}
