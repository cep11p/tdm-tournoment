import { test as base, expect } from '../../e2e/support/diagnostics.js'

import { installTrafficGuard } from './guard.js'
import { resetDatabase } from './reset.js'

export const test = base.extend({
  context: async ({ context }, use) => {
    const guard = await installTrafficGuard(context)
    await use(context)
    guard.assertClean()
  },
  scenarioReset: [
    async ({}, use) => {
      await resetDatabase()
      await use()
    },
    { auto: true },
  ],
})

export { expect }
