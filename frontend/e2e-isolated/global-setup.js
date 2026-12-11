import { chromium } from '@playwright/test'

import { loginAs } from '../e2e/support/auth.js'
import { organizerCredentials } from './support/env.js'
import { installTrafficGuard } from './support/guard.js'
import { assertLockOwned, markBaselineFresh, resetDatabase } from './support/reset.js'

const BASE_URLS = new Set(['http://localhost:5174', 'http://127.0.0.1:5174'])

export default async function globalSetup() {
  const baseURL = process.env.E2E_BASE_URL ?? ''

  if (!BASE_URLS.has(baseURL)) {
    throw new Error('E2E_BASE_URL de la suite aislada tiene que ser el puerto 5174.')
  }

  if (!process.env.E2E_RUN_ID) {
    throw new Error('Esta suite se ejecuta con npm run test:e2e:isolated. Sin el supervisor no hay reset.')
  }

  await assertLockOwned()
  await resetDatabase()

  const browser = await chromium.launch()
  const context = await browser.newContext({
    baseURL,
    locale: 'es-AR',
    timezoneId: 'America/Argentina/Buenos_Aires',
    viewport: { width: 1400, height: 1000 },
  })
  const guard = await installTrafficGuard(context)
  const page = await context.newPage()

  try {
    const profile = await loginAs(page, organizerCredentials())

    if (profile?.capabilities?.table_allocation_enabled !== false) {
      throw new Error('GET /me no confirmó table_allocation_enabled=false después del reset inicial.')
    }

    guard.assertClean()
    await markBaselineFresh()
  } finally {
    await browser.close()
  }
}
