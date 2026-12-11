import { loginAs } from '../../e2e/support/auth.js'
import { organizerCredentials } from '../support/env.js'
import { expect, test } from '../support/fixture.js'
import { listTournaments } from '../support/reset.js'

const DEMO_TOURNAMENTS = ['Torneo Demo TDM', 'Torneo Demo TDM — Finalizado']

function sameNames(names) {
  return [...names].sort()
}

test('el demo arranca con los torneos sembrados', async ({ page, diagnostics }) => {
  test.setTimeout(360_000)

  await test.step('tdm_e2e tiene solo los dos torneos del seed', async () => {
    const catalog = await listTournaments()

    expect(catalog.database).toBe('tdm_e2e')
    expect(sameNames(catalog.names)).toEqual(sameNames(DEMO_TOURNAMENTS))
  })

  await test.step('el listado muestra esos torneos y no un alta previa', async () => {
    const profile = await loginAs(page, organizerCredentials())
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)

    await page.getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()

    for (const name of DEMO_TOURNAMENTS) {
      await expect(page.getByRole('row').getByText(name, { exact: true })).toBeVisible()
    }

    await expect(page.getByText('E2E Humo')).toHaveCount(0)
  })

  diagnostics.expectClean()
})
