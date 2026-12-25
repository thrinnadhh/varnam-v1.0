import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "varnam-boutique-qr",
    entrypoint: "./src/worker.ts",
    domains: ["vastramqr.com", "www.vastramqr.com"],
    compatibilityDate: "2026-12-21",
    compatibilityFlags: ["nodejs_compat"],
    triggers: [{ type: "scheduled", schedule: "0 * * * *" }],
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      IMAGES: bindings.images(),
    },
  }),
});
