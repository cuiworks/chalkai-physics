import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@chalkai-physics/dsl": path.resolve(__dirname, "packages/dsl/src/index.ts"),
      "@chalkai-physics/board-engine": path.resolve(__dirname, "packages/board-engine/src/index.ts"),
      "@chalkai-physics/pack-core": path.resolve(__dirname, "packages/packs/core/src/index.ts"),
      "@chalkai-physics/pack-mechanics": path.resolve(__dirname, "packages/packs/mechanics/src/index.ts"),
      "@chalkai-physics/pack-kinematics": path.resolve(__dirname, "packages/packs/kinematics/src/index.ts"),
      "@chalkai-physics/pack-electricity": path.resolve(__dirname, "packages/packs/electricity/src/index.ts"),
      "@chalkai-physics/pack-electromagnetism": path.resolve(__dirname, "packages/packs/electromagnetism/src/index.ts"),
      "@chalkai-physics/pack-optics": path.resolve(__dirname, "packages/packs/optics/src/index.ts"),
      "@chalkai-physics/pack-thermal-waves": path.resolve(__dirname, "packages/packs/thermal-waves/src/index.ts"),
      "@chalkai-physics/volc": path.resolve(__dirname, "packages/volc/src/index.ts"),
      "@chalkai-physics/orchestrator": path.resolve(__dirname, "packages/orchestrator/src/index.ts"),
      "@chalkai-physics/server/store": path.resolve(__dirname, "apps/server/src/store.ts"),
      "@chalkai-physics/server/jobs": path.resolve(__dirname, "apps/server/src/jobs.ts"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["packages/**/*.test.ts", "apps/**/*.test.ts", "examples/**/*.test.ts"],
  },
});
