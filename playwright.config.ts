import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  workers: 1,
  reporter: "line",
  use: {
    baseURL: "http://127.0.0.1:1420",
    viewport: { width: 1120, height: 756 },
    locale: "zh-CN",
    colorScheme: "light",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "pnpm dev",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: false,
  },
});
