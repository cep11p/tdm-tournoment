import { apiRequest, collectionData } from '../support/apiSession.js'
import { memberCheckedIn, playerRegistered, readCompetitionIsolationState } from '../support/competitionIsolationState.js'
import { expect, test } from '../support/fixture.js'
import {
  backToCompetition, competitionRow, loginAsOrganizer, openCompetitionByName, openTournamentByName,
} from '../support/navigation.js'
import {
  confirmSinglesRegistration, createTournament, fillCompetitionForm, findSinglesPlayerRow,
  markAllPresent, openCreateCompetitionDialog, openSinglesRegistration, saveCompetition,
} from '../support/tournamentFlow.js'
import { DEFAULT_LOCATION, executionDate, openSection } from '../support/ui.js'

const tournament = 'C8 Inscripciones'
const primary = 'C8 Individual A'
const secondary = 'C8 Individual B'
const groupName = 'Grupo A'
const remove = 'Eliminar inscripción'
const state = (name = primary) => readCompetitionIsolationState(tournament, name)
const card = (scope, name) => scope.locator('article').filter({ hasText: name })
const action = (scope) => scope.getByRole('button', { name: remove, exact: true })
const participants = (page) => page.getByRole('button', { name: /Participantes/ })
const listed = (page) => page.getByRole('dialog', { name: 'Jugadores inscriptos' })

async function createCompetition(page, name) {
  const dialog = await openCreateCompetitionDialog(page)
  await fillCompetitionForm(dialog, {
    name, category: 'Primera', type: 'singles', format: 'groups_knockout',
    pointsPerSet: '11', qualifiedPerGroup: '2', thirdPlace: 'playoff',
    bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
  })
  await saveCompetition(dialog)
  await expect(competitionRow(page, name)).toHaveCount(1)
  return (await state(name)).competition.id
}

async function expectDelete(page, path, trigger) {
  const result = page.waitForResponse(response =>
    response.request().method() === 'DELETE' && new URL(response.url()).pathname === '/api/v1' + path,
  )
  await trigger.click()
  expect((await result).status()).toBe(204)
}

async function deleteRegistration(page, scope, entry, accredited) {
  const row = card(scope, entry.display_name)
  await action(row).click()
  const dialog = page.getByRole('dialog', { name: remove })
  await expect(dialog).toContainText(entry.display_name)
  await expect(dialog).toContainText(primary)
  await expect(dialog).toContainText('inscripciones en otras competencias')
  await expect(action(dialog)).toBeEnabled()
  const warning = dialog.getByText(/Se perderá la acreditación/)
  if (accredited) await expect(warning).toContainText(entry.display_name)
  else await expect(warning).toHaveCount(0)

  await expectDelete(page, `/competitions/${entry.competition_id}/registrations/${entry.id}`, action(dialog))
  await expect(scope.getByText('Inscripción eliminada.', { exact: true })).toBeVisible()
  await expect(row).toHaveCount(0)
  const persisted = await state()
  expect(playerRegistered(persisted, entry.display_name)).toBe(false)
  expect(persisted.entries.map(item => item.id)).not.toContain(entry.id)
}

test('C8: eliminación administrativa, aislamiento, reinscripción y bloqueo deportivo', async ({ page, diagnostics }) => {
  await loginAsOrganizer(page)
  await createTournament(page, { name: tournament, location: DEFAULT_LOCATION, date: executionDate() })
  await openTournamentByName(page, tournament)
  const a = await createCompetition(page, primary)
  const b = await createCompetition(page, secondary)
  const post = async (path, data, expectedStatus = 201) =>
    (await apiRequest(page, { path, data, method: 'POST', expectedStatus })).body.data
  const register = (competition, player) => post(`/competitions/${competition}/registrations`, { player_id: player.id })
  const players = collectionData((await apiRequest(page, { path: '/players?sort=id', expectedStatus: 200 })).body)
  const entries = []
  for (const player of players.slice(0, 5)) entries.push(await register(a, player))
  const [plain, target, grouped, left, right] = entries
  await register(b, players[1])
  const before = await state(secondary)
  expect(playerRegistered(before, target.display_name)).toBe(true)
  const group = await post(`/competitions/${a}/groups`, { name: groupName })
  for (const entry of [left, right, grouped]) {
    await post(`/groups/${group.id}/players`, { competition_entry_id: entry.id })
  }
  await openCompetitionByName(page, primary)
  const checkIn = page.getByRole('button', { name: /Check-in/ })
  const navigations = []
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) navigations.push(frame.url())
  })

  await test.step('Sin grupo, sin acreditación y actualización inmediata', async () => {
    await expect(participants(page)).toContainText('5 inscriptos')
    await participants(page).click()
    await deleteRegistration(page, listed(page), plain, false)
    await expect(listed(page).locator('article')).toHaveCount(4)
    await expect(participants(page)).toContainText('4 inscriptos')
    await expect(checkIn).toContainText('4 pendientes')
    await page.keyboard.press('Escape')
  })

  await test.step('Acreditación, advertencia y conservación de la otra competencia', async () => {
    await markAllPresent(page)
    await expect(checkIn).toContainText('4 presentes')
    await participants(page).click()
    await deleteRegistration(page, listed(page), target, true)
    await expect(listed(page).locator('article')).toHaveCount(3)
    await expect(participants(page)).toContainText('3 inscriptos')
    await expect(checkIn).toContainText('3 presentes')
    await expect(page.locator('#competition-check-in-panel')).not.toContainText(target.display_name)
    expect(navigations).toEqual([])
    expect((await state(secondary)).entries).toEqual(before.entries)
    expect((await state(secondary)).members).toEqual(before.members)
  })

  await test.step('El grupo bloquea la acción y la API rechaza el borrado directo', async () => {
    const row = card(listed(page), grouped.display_name)
    await expect(row).toContainText('primero quitá al participante del grupo')
    await expect(action(row)).toHaveCount(0)
    const rejected = await apiRequest(page, {
      method: 'DELETE', path: `/competitions/${a}/registrations/${grouped.id}`, expectedStatus: 422,
    })
    expect(rejected.body.errors.entry[0]).toContain('grupo')
    await page.keyboard.press('Escape')
  })

  await test.step('Quitar del grupo y eliminar desde la gestión de inscripciones', async () => {
    await openSection(page, /Fase de grupos/)
    await page.getByRole('row').filter({ hasText: groupName }).getByRole('link', { name: /Ver partidos|Abrir grupo/ }).click()
    await page.getByRole('button', { name: 'Acciones de ' + grouped.display_name }).click()
    await page.getByRole('menuitem', { name: 'Quitar del grupo' }).click()
    const dialog = page.getByRole('dialog', { name: 'Quitar participante' })
    await expectDelete(page, `/groups/${group.id}/players/${grouped.id}`, dialog.getByRole('button', { name: 'Quitar del grupo' }))
    await expect(dialog).toBeHidden()
    const afterRemoval = await state()
    expect(playerRegistered(afterRemoval, grouped.display_name)).toBe(true)
    expect(afterRemoval.groups[0].entries.map(item => item.display_name)).not.toContain(grouped.display_name)
    await backToCompetition(page, primary)
    await participants(page).click()
    await listed(page).getByRole('link', { name: 'Gestionar inscripciones' }).click()
    await expect(page.locator('article')).toHaveCount(3)
    navigations.length = 0
    await deleteRegistration(page, page, grouped, true)
    await expect(page.locator('article')).toHaveCount(2)
    expect(navigations).toEqual([])
    await backToCompetition(page, primary)
  })

  await test.step('Reinscribir al mismo jugador sin recuperar su acreditación anterior', async () => {
    const dialog = await openSinglesRegistration(page, primary)
    const row = await findSinglesPlayerRow(dialog, target.display_name)
    await row.getByRole('checkbox').check()
    await confirmSinglesRegistration(dialog)
    await expect(card(page, target.display_name)).toBeVisible()
    const current = await state()
    expect(memberCheckedIn(current, target.display_name).checked_in).toBe(false)
    expect(current.members.find(m => m.display_name === target.display_name).player_id).toBe(players[1].id)
    expect((await state(secondary)).members).toEqual(before.members)
  })

  await test.step('Un set real bloquea la eliminación de un inscripto que sigue sin grupo', async () => {
    const current = await state()
    expect(current.games).toHaveLength(1)
    expect(current.groups[0].entries.map(item => item.display_name)).not.toContain(target.display_name)
    expect(current.games[0].status).toBe('pending')
    await post(`/games/${current.games[0].id}/sets`, { set_number: 1, player1_score: 11, player2_score: 6 }, 200)
    await backToCompetition(page, primary)
    await expect(participants(page)).toContainText('3 inscriptos')
    await participants(page).click()
    await expect(listed(page)).toContainText('No se pueden eliminar inscripciones')
    await expect(card(listed(page), target.display_name)).toBeVisible()
    await expect(action(listed(page))).toHaveCount(0)
    const renewed = current.entries.find(item => item.display_name === target.display_name)
    const rejected = await apiRequest(page, {
      method: 'DELETE', path: `/competitions/${a}/registrations/${renewed.id}`, expectedStatus: 422,
    })
    expect(rejected.body.errors.competition[0]).toContain('partidos iniciados')
    const locked = await state()
    expect(locked.games[0].status).toBe('in_progress')
    expect(locked.entries).toEqual(current.entries)
  })
  diagnostics.expectClean()
})
