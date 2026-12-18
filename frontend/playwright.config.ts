import fs from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const customExecutable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
const hasSystemChrome =
  fs.existsSync("/opt/google/chrome/chrome") || fs.existsSync("/usr/bin/google-chrome");

export default defineConfig({
  testDir: "./e2e",
  timeout: 45_000,
  expect: {
    timeout: 10_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    userAgent: devices["iPhone 14 Pro"].userAgent,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    browserName: "chromium",
    baseURL: "http://127.0.0.1:4173",
    trace: "off",
    screenshot: "only-on-failure",
    launchOptions: {
      ...(customExecutable
        ? { executablePath: customExecutable }
        : hasSystemChrome
          ? { channel: "chrome" }
          : {}),
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    },
  },
  webServer: {
    command: "VITE_DEMO_MODE=true npm run dev -- --host 127.0.0.1 --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
