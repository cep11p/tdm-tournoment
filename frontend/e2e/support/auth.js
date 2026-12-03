import { expect } from '@playwright/test'

import { isApiGet } from './diagnostics'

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
export async function loginAs(page, { username, password }) {
  const meResponse = page.waitForResponse((response) => isApiGet('/me')(response) && response.ok(), {
    timeout: 30_000,
  })

  await page.goto('/')
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#password').press('Enter')
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()

  return (await (await meResponse).json()).data
}
