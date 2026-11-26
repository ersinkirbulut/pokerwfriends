import { bindings, defineConfig, exports } from "cf/config";

export default defineConfig({
  worker: {
    name: "masa-poker",
    entrypoint: "./src/worker.mjs",
    compatibilityDate: "2026-11-26",
    exports: { PokerRoom: exports.durableObject({ storage: "sqlite" }) },
    env: { ROOMS: bindings.durableObject({ worker: "masa-poker", exportName: "PokerRoom" }) },
    assets: { runWorkerFirst: ["/api/*"] },
    observability: { enabled: true, traces: { enabled: true } },
  },
});
