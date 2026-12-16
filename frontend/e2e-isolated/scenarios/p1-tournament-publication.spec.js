import { expect, test } from '../support/fixture.js'
import { loginAsOrganizer, openTournamentByName } from '../support/navigation.js'
import { loginAsRole, logoutRole } from '../support/roleAuth.js'
import { createTournament } from '../support/tournamentFlow.js'
import { DEFAULT_LOCATION, executionDate, openSection } from '../support/ui.js'

test.use({ video: 'off' })

const TOURNAMENT = 'P1 Publicación'

test('P1: publicación administrativa del torneo', async ({ page }) => {
  await loginAsOrganizer(page)
  await createTournament(page, {
    name: TOURNAMENT,
    location: DEFAULT_LOCATION,
    date: executionDate(),
  })
  await openTournamentByName(page, TOURNAMENT)

  await expect(page.getByText('Borrador', { exact: true }).first()).toBeVisible()
  await openSection(page, /Portal público/)
  await expect(page.getByTestId('portal-publication-status')).toContainText('No publicado')
  await expect(page.getByText('solo la información general del torneo')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copiar enlace' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Abrir portal' })).toHaveCount(0)

  await page.getByRole('button', { name: 'Publicar torneo' }).click()
  await expect(page.getByText('Torneo publicado. La consulta pública muestra solo la información general.')).toBeVisible()
  await expect(page.getByTestId('portal-publication-status')).toContainText('Publicado')
  await expect(page.getByText('Borrador', { exact: true }).first()).toBeVisible()

  await page.reload()
  await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
  await openSection(page, /Portal público/)
  await expect(page.getByTestId('portal-publication-status')).toContainText('Publicado')
  await expect(page.getByText('Borrador', { exact: true }).first()).toBeVisible()

  await logoutRole(page)
  await loginAsRole(page, 'player')
  await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
  await openTournamentByName(page, TOURNAMENT)
  await openSection(page, /Portal público/)
  await expect(page.getByTestId('portal-publication-status')).toContainText('Publicado')
  await expect(page.getByRole('button', { name: 'Publicar torneo' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Despublicar torneo' })).toHaveCount(0)

  await logoutRole(page)
  await loginAsOrganizer(page)
  await openTournamentByName(page, TOURNAMENT)
  await openSection(page, /Portal público/)
  await page.getByRole('button', { name: 'Despublicar torneo' }).click()
  await page.getByRole('button', { name: 'Confirmar despublicación' }).click()
  await expect(page.getByText('Torneo despublicado. El identificador público se conserva.')).toBeVisible()
  await expect(page.getByTestId('portal-publication-status')).toContainText('No publicado')

  await page.reload()
  await expect(page.getByRole('heading', { name: TOURNAMENT, exact: true })).toBeVisible()
  await openSection(page, /Portal público/)
  await expect(page.getByTestId('portal-publication-status')).toContainText('No publicado')
  await expect(page.getByText('Borrador', { exact: true }).first()).toBeVisible()
})
