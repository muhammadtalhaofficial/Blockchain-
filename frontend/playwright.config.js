const { defineConfig, devices } = require('@playwright/test');

/**
 * VeriFlow end-to-end tests.
 *
 * Drives the real Next.js frontend against the real FastAPI backend. Both
 * servers are started automatically if not already running (reuseExistingServer),
 * so `npx playwright test` works from a clean machine or in CI.
 */
const PY = process.env.VERIFLOW_PY ||
  'C:/Users/Venom/Downloads/veriflow/.venv/Scripts/python.exe';

module.exports = defineConfig({
  testDir: './e2e',
  timeout: 45000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  workers: 1, // shared backend state → run serially
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3000',
    headless: true,
    trace: 'on-first-retry',
    actionTimeout: 10000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: [
    {
      command: `${PY} -m uvicorn main:app --port 8000`,
      cwd: '../backend',
      url: 'http://localhost:8000/health',
      reuseExistingServer: true,
      timeout: 60000,
      // E2E registers many accounts quickly — relax the auth rate limiter so the
      // suite doesn't trip it (the limiter itself is unit-tested in test_hardening).
      env: { VERIFLOW_AUTH_RATE_MAX: '5000', VERIFLOW_RATE_MAX: '10000' },
    },
    {
      command: 'npm run dev',
      cwd: '.',
      url: 'http://localhost:3000',
      reuseExistingServer: true,
      timeout: 120000,
    },
  ],
});
