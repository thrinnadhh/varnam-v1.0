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

const worker = {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContext): Promise<Response> {
    attachWorkerEnv(env);
    return vinextHandler.fetch(request, env as never, ctx);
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
