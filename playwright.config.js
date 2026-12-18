import { defineConfig, devices } from '@playwright/test';

const port = process.env.REPLAY_TEST_PORT ?? '4196';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  workers: 2,
  use: { baseURL },
  webServer: {
    command: `npm run build && npm exec vite -- preview --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'mobile-webkit', use: { ...devices['iPhone 13'] } },
  ],
});
