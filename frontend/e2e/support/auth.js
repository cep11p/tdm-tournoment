import { expect } from '@playwright/test'

/**
 * Inicia sesión por el formulario de Keycloak (el realm no habilita el
 * password grant).
 *
 * keycloak-js guarda el token en memoria y vuelve siempre a la URL de inicio:
 * después del login hay que navegar dentro de la SPA (clics), no con
 * page.goto(), que reinicia la sesión y regresa a la página principal.
 */
export async function loginAs(page, { username, password }) {
  await page.goto('/')
  await page.locator('#username').fill(username)
  await page.locator('#password').fill(password)
  await page.locator('#password').press('Enter')
  await expect(page.getByRole('button', { name: 'Cerrar sesión' })).toBeVisible()
}
