import { defineConfig, devices } from '@playwright/test'

const port = Number(process.env.SCLAW_E2E_PORT ?? 31515)
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '*.spec.ts',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: 'list',
  use: { baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1600, height: 1000 },
    launchOptions: { args: ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } } }],
  webServer: {
    command: '../node_modules/.bin/tsx tests/e2e/start.ts',
    url: `http://127.0.0.1:${port}/api/settings`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
})
