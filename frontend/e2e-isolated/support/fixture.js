import { clearSensitiveLoginFields } from '../../e2e/support/auth.js'
import { test as base, expect } from '../../e2e/support/diagnostics.js'

import { installTrafficGuard } from './guard.js'
import { prepareScenario } from './reset.js'

export const test = base.extend({
  context: async ({ context }, use) => {
    const guard = await installTrafficGuard(context)
    await use(context)
    guard.assertClean()
  },
  // El arranque deja un reset sin usar. El primer test lo consume.
  // El resto pide el suyo. Un test no tiene que acordarse de llamarlo.
  scenarioReset: [
    async ({}, use) => {
      await prepareScenario()
      await use()
    },
    { auto: true },
  ],
  clearLoginSecrets: [
    async ({ page }, use, testInfo) => {
      await use()

      if (testInfo.errors.length > 0) {
        await clearSensitiveLoginFields(page)
      }
    },
    { auto: true },
  ],
})

export { expect }
