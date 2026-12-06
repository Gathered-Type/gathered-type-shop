import { prepareSite } from "./tools/prepare-site.mjs";
import { defineConfig } from "vitest/config";
import path from "node:path";
prepareSite(process.cwd());
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve("src"),
      "@payload-config": path.resolve("src/payload.config.ts"),
    },
  },
  test: {
    include: ["tests/app/**/*.test.ts", "private/tests/**/*.test.ts"],
    fileParallelism: false,
    // Preserve recorded calls from setup and beforeAll hooks across tests.
    clearMocks: false,
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
