import { defineConfig, devices } from '@playwright/test'

/**
 * Pruebas E2E con Playwright Test. Se ejecutan desde el host contra el stack
 * de docker compose ya levantado (frontend, API y Keycloak): la configuración
 * no arranca servidores ni modifica datos.
 *
 * Credenciales: variables de entorno o `e2e/.env.e2e` (excluido de Git; ver
 * `e2e/.env.e2e.example`).
 */
try {
  process.loadEnvFile(new URL('./e2e/.env.e2e', import.meta.url))
} catch {
  // Sin archivo local: se usan las variables de entorno del proceso.
}

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/support/**',
  outputDir: './test-results',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:5173',
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1400, height: 1000 },
    actionTimeout: 10_000,
    navigationTimeout: 20_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1400, height: 1000 } } }],
})
