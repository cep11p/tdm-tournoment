import { clearSensitiveLoginFields } from '../../e2e/support/auth.js'
import { test as base, expect } from './fixture.js'

async function clearLoginSecrets(page) {
  await clearSensitiveLoginFields(page)

  for (const frame of page.frames()) {
    const fields = frame.locator('#username')
    const count = await fields.count().catch(() => 0)

    for (let index = 0; index < count; index += 1) {
      await fields
        .nth(index)
        .evaluate((element) => {
          element.value = ''
        })
        .catch(() => {})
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
