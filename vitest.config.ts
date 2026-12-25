import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@chalkaloud/dsl": path.resolve(__dirname, "packages/dsl/src/index.ts"),
      "@chalkaloud/board-engine": path.resolve(__dirname, "packages/board-engine/src/index.ts"),
      "@chalkaloud/pack-core": path.resolve(__dirname, "packages/packs/core/src/index.ts"),
      "@chalkaloud/pack-mechanics": path.resolve(__dirname, "packages/packs/mechanics/src/index.ts"),
      "@chalkaloud/pack-kinematics": path.resolve(__dirname, "packages/packs/kinematics/src/index.ts"),
      "@chalkaloud/pack-electricity": path.resolve(__dirname, "packages/packs/electricity/src/index.ts"),
      "@chalkaloud/pack-electromagnetism": path.resolve(__dirname, "packages/packs/electromagnetism/src/index.ts"),
      "@chalkaloud/pack-optics": path.resolve(__dirname, "packages/packs/optics/src/index.ts"),
      "@chalkaloud/pack-thermal-waves": path.resolve(__dirname, "packages/packs/thermal-waves/src/index.ts"),
      "@chalkaloud/volc": path.resolve(__dirname, "packages/volc/src/index.ts"),
      "@chalkaloud/orchestrator": path.resolve(__dirname, "packages/orchestrator/src/index.ts"),
      "@chalkaloud/server/store": path.resolve(__dirname, "apps/server/src/store.ts"),
      "@chalkaloud/server/jobs": path.resolve(__dirname, "apps/server/src/jobs.ts"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "examples/**/*.test.ts"],
  },
});
