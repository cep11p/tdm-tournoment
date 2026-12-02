import { expect } from '@playwright/test'

import { isApiGet } from './diagnostics'

/**
 * Inicia sesión por el formulario de Keycloak (el realm no habilita el
 * password grant).
 *
 * keycloak-js guarda el token en memoria. El login de estas pruebas entra
 * por la raíz. page.reload() y page.goto() a una ruta interna vuelven a
 * reiniciar Keycloak: la ruta no se conserva (AUTH-1, pendiente). La
 * navegación que sí conserva la ruta es la del router de la SPA.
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
