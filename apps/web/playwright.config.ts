import { defineConfig, devices } from "@playwright/test";

// Runs in the e2e service against a fresh dev stack; see "End-to-end tests" in AGENTS.md.
export default defineConfig({
  testDir: "e2e",
  use: {
    baseURL: process.env.ZILL_E2E_BASE_URL, // http://web:3000 in the e2e service
    trace: "retain-on-failure",
  },
  projects: [
    // Completes the setup page and saves the logged-in state. T-014 writes it.
    { name: "setup", testMatch: /.*\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      dependencies: ["setup"],
    },
  ],
});
