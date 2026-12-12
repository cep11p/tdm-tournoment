import { defineConfig, devices } from '@playwright/test'

import { isolatedTimeouts, readSlowMo } from './e2e-isolated/support/timeouts.js'

/**
 * Suite destructiva contra el stack aislado. No arranca servidores.
 * La corrida entra por `e2e-isolated/run.mjs`, que sostiene el lock.
 */
try {
  process.loadEnvFile(new URL('./e2e-isolated/.env.e2e', import.meta.url))
} catch {
  // Sin archivo local: las variables tienen que venir del proceso.
}

const baseURL = process.env.E2E_BASE_URL ?? ''

if (baseURL !== 'http://localhost:5174' && baseURL !== 'http://127.0.0.1:5174') {
  throw new Error(
    `E2E_BASE_URL de la suite aislada tiene que ser el puerto 5174. Valor efectivo: "${baseURL}".`,
  )
}

const slowMo = readSlowMo(process.env.E2E_SLOW_MO)
const timeouts = isolatedTimeouts(slowMo)

export default defineConfig({
  testDir: './e2e-isolated',
  testIgnore: ['**/support/**'],
  globalSetup: './e2e-isolated/global-setup.js',
  outputDir: './test-results-isolated',
  timeout: timeouts.timeout,
  globalTimeout: timeouts.globalTimeout,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report-isolated' }]],
  use: {
    baseURL,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1400, height: 1000 },
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
    launchOptions: slowMo > 0 ? { slowMo } : {},
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 1000 } },
    },
  ],
})
