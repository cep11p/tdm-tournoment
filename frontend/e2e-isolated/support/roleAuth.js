import { loginAs } from '../../e2e/support/auth.js'
import { assertCredentialsForRoles, credentialsFor } from './env.js'
import { bindApiSession, clearApiSession, watchApiAuthorization } from './apiSession.js'
import { assertRoleProfile } from './roleProfile.js'

export async function loginAsRole(page, role) {
  assertCredentialsForRoles([role])
  clearApiSession(page)

  const pending = watchApiAuthorization(page)
  pending.promise.catch(() => {})

  try {
    const profile = await loginAs(page, credentialsFor(role))
    const authorization = await pending.promise
    assertRoleProfile(profile, role)
    bindApiSession(page, authorization, { role, profileEmail: profile.email })
    return profile
  } catch (error) {
    pending.cancel()
    clearApiSession(page)
    throw error
  }
}

export async function logoutRole(page) {
  clearApiSession(page)
  await page.getByRole('button', { name: 'Cerrar sesión' }).click()
  await page.locator('#username').waitFor({ timeout: 30_000 })
}
