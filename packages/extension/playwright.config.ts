import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "tests",
  timeout: 60_000,
  workers: 2,
  reporter: [["list"]],
  use: { browserName: "chromium", headless: true },
});
