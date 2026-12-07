import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { prepareSite } from "./tools/prepare-site.mjs";
import { defineConfig } from "@playwright/test";
if (existsSync(".env")) loadEnvFile();
prepareSite(process.cwd());
export default defineConfig({
  testDir: "tests/browser",
  workers: 1,
  timeout: 120000,
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || "http://localhost:3210",
    headless: true,
    screenshot: "only-on-failure",
  },
  reporter: "list",
});
