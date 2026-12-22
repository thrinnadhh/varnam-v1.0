import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { flushScanCountersToPostgres } from "@/lib/cron/flush-scans";

function readCronSecret(): string {
  const cfEnv = (globalThis as { __CF_ENV__?: Record<string, unknown> }).__CF_ENV__;
  const fromCf = typeof cfEnv?.CRON_SECRET === "string" ? cfEnv.CRON_SECRET : "";
  const fromProc = typeof process !== "undefined" ? process.env.CRON_SECRET ?? "" : "";
  return (fromCf || fromProc).trim();
}

function timingSafeBearerMatch(authHeader: string | null, secret: string): boolean {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return false;
  const provided = authHeader.slice(7);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(secret, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function handleFlush(req: Request) {
  const cronSecret = readCronSecret();
  if (!cronSecret) {
    return NextResponse.json({ error: "CRON_SECRET_NOT_CONFIGURED" }, { status: 503 });
  }

  if (!timingSafeBearerMatch(req.headers.get("authorization"), cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await flushScanCountersToPostgres();
  if (!result.ok) {
    return NextResponse.json({ error: result.error || "Scan flush failed" }, { status: 500 });
  }

  return NextResponse.json({ flushed: result.flushed });
}

export async function GET(req: Request) {
  return handleFlush(req);
}

export async function POST(req: Request) {
  return handleFlush(req);
}
