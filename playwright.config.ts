import { defineConfig } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 4317);
/** Set E2E_BASE_URL to run the suite against a deployed site instead of a local build. */
const remoteBaseUrl = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  workers: 3,
  reporter: "list",
  use: {
    baseURL: remoteBaseUrl ?? `http://127.0.0.1:${port}`,
    browserName: "chromium",
  },
  ...(remoteBaseUrl === undefined
    ? {
        webServer: {
          // The real Worker code, so links and reviews can be made
          command: `npm run build && node scripts/local-server.ts --port ${port}`,
          url: `http://127.0.0.1:${port}`,
          reuseExistingServer: false,
        },
      }
    : {}),
  projects: [
    {
      name: "phone-small",
      use: { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 },
    },
    {
      name: "phone",
      use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
    },
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
  ],
});
