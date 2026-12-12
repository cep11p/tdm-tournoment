import { pairDisplayName, PAIRS } from './doublesPairs.js'
import { expect } from './fixture.js'

export function playerResult(dialog, playerName) {
  return dialog.locator('li').filter({ hasText: playerName })
}

export async function searchPlayer(dialog, playerName) {
  await dialog.getByLabel('Buscar jugador').fill(playerName.split(' ').at(-1))
  await dialog.getByRole('button', { name: 'Buscar', exact: true }).click()
  await expect(playerResult(dialog, playerName)).toBeVisible()
}

export async function selectPlayer(dialog, playerName) {
  await searchPlayer(dialog, playerName)
  const row = playerResult(dialog, playerName)
  await expect(row).toContainText('Sin categoría')
  await row.getByRole('button', { name: 'Seleccionar' }).click()
}

export async function registerPair(page, pair, { checkDuplicateSelection = false } = {}) {
  await page.getByRole('button', { name: 'Registrar pareja' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar pareja' })
  await expect(dialog.getByRole('button', { name: 'Confirmar pareja' })).toBeDisabled()

  await selectPlayer(dialog, pair.members[0])
  await expect(dialog.getByRole('button', { name: 'Confirmar pareja' })).toBeDisabled()

  if (checkDuplicateSelection) {
    await searchPlayer(dialog, pair.members[0])
    await expect(playerResult(dialog, pair.members[0])).toContainText('Ya elegido')
    await expect(
      playerResult(dialog, pair.members[0]).getByRole('button', { name: 'Seleccionar' }),
    ).toHaveCount(0)
  }

  await selectPlayer(dialog, pair.members[1])
  await expect(dialog.getByText(pair.members[0]).first()).toBeVisible()
  await expect(dialog.getByText(pair.members[1]).first()).toBeVisible()
  await dialog.getByRole('button', { name: 'Confirmar pareja' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`Pareja "${pairDisplayName(pair)}" registrada correctamente.`)).toBeVisible()
}

export async function expectRegisteredPlayersBlocked(page) {
  await page.getByRole('button', { name: 'Registrar pareja' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar pareja' })

  for (const player of PAIRS[0].members) {
    await searchPlayer(dialog, player)
    const row = playerResult(dialog, player)
    await expect(row).toContainText('Ya inscripto')
    await expect(row.getByRole('button', { name: 'Seleccionar' })).toHaveCount(0)
  }

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
}

export function checkInCard(page, pair) {
  return page.getByRole('listitem').filter({ hasText: pairDisplayName(pair) })
}

export function checkInCards(page) {
  return page.getByRole('listitem').filter({ has: page.getByRole('button', { name: /./ }) }).filter({ hasText: ' / ' })
}
