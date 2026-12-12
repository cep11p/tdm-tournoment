import { expect } from './fixture.js'
import {
  openScopedResult,
  saveSplitDecider,
  saveSplitOpening,
  saveStraightSets,
} from './resultsUi.js'
import {
  lineupFor,
  playerOptionLabel,
  SLOT_MODALITIES,
  TEAM_NAMES,
  TEAMS,
} from './teamRoster.js'
import { escapeRegExp, resultDialog } from './ui.js'

export function modalityLabel(slot) {
  return SLOT_MODALITIES[slot] === 'doubles' ? 'Dobles' : 'Individual'
}

export function rubberCard(page, slot) {
  return page.locator('article').filter({ hasText: `${slot}. ${modalityLabel(slot)}` })
}

export function lineupEditor(page) {
  return page.locator('h3').filter({ hasText: 'Plantel' }).locator('xpath=..')
}

export async function registerTeam(page, team, { checkDuplicateSelection = false } = {}) {
  await page.getByRole('button', { name: 'Registrar equipo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar equipo' })
  await expect(dialog.getByRole('button', { name: 'Confirmar equipo' })).toBeDisabled()
  await dialog.getByLabel('Nombre del equipo').fill(team.name)

  await dialog.getByLabel('Jugador 1').selectOption({ label: playerOptionLabel(team.members[0]) })

  if (checkDuplicateSelection) {
    const second = dialog.getByLabel('Jugador 2')
    await expect(second.locator('option', { hasText: playerOptionLabel(team.members[0]) })).toHaveCount(0)
  }

  for (const [index, member] of team.members.entries()) {
    if (index === 0) {
      continue
    }

    await dialog.getByLabel(`Jugador ${index + 1}`).selectOption({ label: playerOptionLabel(member) })
  }

  await expect(dialog.getByRole('button', { name: 'Confirmar equipo' })).toBeEnabled()
  await dialog.getByRole('button', { name: 'Confirmar equipo' }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText(`Equipo "${team.name}" registrado correctamente.`)).toBeVisible()
}

export async function expectRegisteredPlayersBlocked(page) {
  await page.getByRole('button', { name: 'Registrar equipo' }).click()
  const dialog = page.getByRole('dialog', { name: 'Registrar equipo' })
  await expect(dialog.getByLabel('Jugador 1')).toBeVisible()

  for (const member of TEAMS[0].members) {
    await expect(
      dialog.getByLabel('Jugador 1').locator('option', { hasText: playerOptionLabel(member) }),
    ).toHaveCount(0)
  }

  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
}

export function teamCard(page, team) {
  return page.locator('article').filter({ hasText: team.name })
}

export function checkInCard(page, team) {
  return page.getByRole('listitem').filter({ hasText: team.name })
}

export async function markTeamMembersPresent(card, members) {
  for (const member of members) {
    await card.getByRole('button', { name: member }).click()
  }
}

export async function fillLineup(page, slot, { observeDuplicate = false } = {}) {
  const editor = lineupEditor(page)
  await expect(editor).toBeVisible()
  await expect(editor.locator('h3')).toContainText(`Plantel · ${modalityLabel(slot)}`)
  let duplicateAllowed = null

  if (observeDuplicate && slot === 3) {
    const firstSide = editor.locator('select')
    const firstLabel = await firstSide.nth(0).locator('option').nth(1).innerText()
    await firstSide.nth(0).selectOption({ label: firstLabel })
    await firstSide.nth(1).selectOption({ label: firstLabel })
    duplicateAllowed = (await firstSide.nth(0).inputValue()) === (await firstSide.nth(1).inputValue())
  }

  for (const teamName of TEAM_NAMES) {
    const heading = editor.locator('p').filter({ hasText: new RegExp(`^${escapeRegExp(teamName)}$`) })

    if ((await heading.count()) === 0) {
      continue
    }

    const names = lineupFor(teamName, slot)
    const selects = heading.locator('xpath=following-sibling::div[1]//select')
    await expect(selects).toHaveCount(names.length)

    for (const [index, name] of names.entries()) {
      await selects.nth(index).selectOption({ label: name })
    }
  }

  await editor.getByRole('button', { name: 'Guardar plantel' }).click()
  await expect(editor).toBeHidden()

  return duplicateAllowed
}

export async function playRubber(page, { slot, winner, split }) {
  const card = rubberCard(page, slot)
  await expect(card).toContainText(`${slot}. ${modalityLabel(slot)}`)
  await card.getByRole('button', { name: 'Definir integrantes' }).click()
  const duplicateAllowed = await fillLineup(page, slot, { observeDuplicate: slot === 3 })

  for (const name of [...lineupFor(winner, slot)]) {
    await expect(card).toContainText(name)
  }

  await expect(card.getByRole('button', { name: 'Cargar resultado' })).toBeVisible()
  await openScopedResult(card)

  const dialog = resultDialog(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Mejor de 3 · gana con 2 sets')).toBeVisible()

  if (split) {
    await saveSplitOpening(dialog, winner)
    await expect(dialog).toBeHidden()
    await expect(card).toContainText('En juego')
    await openScopedResult(card)
    await expect(dialog).toBeVisible()
    await saveSplitDecider(dialog, winner)
  } else {
    await saveStraightSets(dialog, winner)
  }

  await expect(dialog).toBeHidden()
  await expect(card).toContainText('Finalizado')

  return duplicateAllowed
}

export async function openGroupTie(page) {
  const link = page.getByRole('link', { name: 'Ver enfrentamiento' })

  if (!(await link.isVisible())) {
    await page.locator('details').filter({ hasText: 'Ronda 1' }).locator('summary').click()
  }

  await expect(link).toBeVisible()
  await link.click()
  await expect(page.getByText('Copa 5 · primero en llegar a 3')).toBeVisible()
}
