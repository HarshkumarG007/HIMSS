import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    pool: "forks",
    maxWorkers: 1,
    fileParallelism: false,
    sequence: { shuffle: false },
    include: ["tests/pg/**/*.pg.test.ts"],
    testTimeout: 90_000,
    hookTimeout: 60_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});
