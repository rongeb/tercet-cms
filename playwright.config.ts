import { defineConfig, devices } from '@playwright/test'

const baseURL = 'http://localhost:3100'
export default defineConfig({
  testDir: 'tests/e2e', testMatch: '*.spec.ts', timeout: 30_000, fullyParallel: true, workers: 3,
  forbidOnly: !!process.env.CI, reporter: 'list', outputDir: 'test-results',
  use: { baseURL, actionTimeout: 8_000, locale: 'fr-FR', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'ordinateur', use: { ...devices['Desktop Chrome'] }, testIgnore: 'mobile.spec.ts' },
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: 'mobile.spec.ts' },
  ],
  webServer: { command: 'node tests/e2e/server.ts', url: `${baseURL}/health`, reuseExistingServer: false, timeout: 60_000 },
})
