import { expect } from '@playwright/test'

import { isApiGet } from './diagnostics.js'

/**
 * Inicia sesión por el formulario de Keycloak (el realm no habilita el
 * password grant).
 *
 * keycloak-js guarda el token en memoria. El login de estas pruebas entra
 * por la raíz. Un reload o un goto reinician Keycloak y vuelven a la URL
 * pedida: el redirect_uri lleva path y query, y el hash vuelve con ese intento.
 *
 * Devuelve el cuerpo `data` de GET /api/v1/me.
 */
export async function clearSensitiveLoginFields(page) {
  if (!page || (typeof page.isClosed === 'function' && page.isClosed())) {
    return
  }

  for (const frame of page.frames()) {
    for (const selector of ['#password', 'input[type="password"]']) {
      const fields = frame.locator(selector)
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
}

export async function loginAs(page, { username, password }) {
  const meResponse = page.waitForResponse((response) => isApiGet('/me')(response) && response.ok(), {
    timeout: 30_000,
  })
  meResponse.catch(() => {})

  try {
    await page.goto('/')
    await page.locator('#username').fill(username)
    await page.locator('#password').fill(password)
    await page.locator('#password').press('Enter')
    await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()

    return (await (await meResponse).json()).data
  } catch {
    await clearSensitiveLoginFields(page)
    throw new Error('No se pudo completar el inicio de sesión.')
  }
}
