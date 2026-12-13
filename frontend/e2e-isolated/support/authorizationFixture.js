import { test as base, expect } from './fixture.js'

async function clearLoginSecrets(page) {
  for (const frame of page.frames()) {
    for (const selector of ['#password', 'input[type="password"]', '#username']) {
      const fields = frame.locator(selector)
      const count = await fields.count().catch(() => 0)

      for (let index = 0; index < count; index += 1) {
        await fields.nth(index).fill('').catch(() => {})
      }
    }
  }
}

export const test = base.extend({
  clearLoginSecrets: [
    async ({ page }, use, testInfo) => {
      await use()

      if (testInfo.errors.length > 0) {
        await clearLoginSecrets(page)
      }
    },
    { auto: true },
  ],
})

export { expect }
