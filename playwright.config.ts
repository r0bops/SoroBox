import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  outputDir: '.cache/playwright',
  use: {
    baseURL: 'http://127.0.0.1:5189',
    viewport: { width: 1440, height: 1024 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
    actionTimeout: 4000,
  },
  webServer: {
    command: 'npm run preview -- --port 5189 --strictPort',
    url: 'http://127.0.0.1:5189',
  },
});
