import vinextHandler from "vinext/server/fetch-handler";
import { flushScanCountersToPostgres } from "@/lib/cron/flush-scans";

interface WorkerEnv {
  CRON_SECRET?: string;
  [key: string]: unknown;
}

function attachWorkerEnv(env: WorkerEnv) {
  (globalThis as Record<string, unknown>).__CF_ENV__ = env;
  if (typeof process !== "undefined" && process.env) {
    for (const [k, v] of Object.entries(env)) {
      if (typeof v === "string") {
        process.env[k] = v;
      }
    }
  }
}

function withSecurityHeaders(res: Response, request: Request): Response {
  const headers = new Headers(res.headers);
  if (!headers.has("X-Frame-Options")) headers.set("X-Frame-Options", "DENY");
  if (!headers.has("Content-Security-Policy")) {
    headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }
  if (!headers.has("X-Content-Type-Options")) {
    headers.set("X-Content-Type-Options", "nosniff");
  }
  if (!headers.has("Referrer-Policy")) {
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  }
  if (request.url.startsWith("https://") && !headers.has("Strict-Transport-Security")) {
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

const worker = {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    const reqUrl = new URL(request.url);
    if (reqUrl.hostname === "www.vastramqr.com") {
      reqUrl.hostname = "vastramqr.com";
      reqUrl.protocol = "https:";
      return Response.redirect(reqUrl.toString(), 301);
    }
    attachWorkerEnv(env);
    const res = await vinextHandler.fetch(request, env as never, ctx);
    return withSecurityHeaders(res, request);
  },

  async scheduled(
    _event: ScheduledEvent,
    env: WorkerEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    attachWorkerEnv(env);
    ctx.waitUntil(
      flushScanCountersToPostgres().then((res) => {
        console.log(
          `[cron] flushScanCountersToPostgres -> ok=${res.ok} flushed=${res.flushed}`
        );
      })
    );
  },
};

export default worker;
