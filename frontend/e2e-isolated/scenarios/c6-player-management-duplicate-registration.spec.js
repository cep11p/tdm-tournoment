import { watchAllocationTraffic } from '../support/allocationTraffic.js'
import { apiRequest, collectionData } from '../support/apiSession.js'
import {
  playerRegistered,
  readCompetitionIsolationState,
} from '../support/competitionIsolationState.js'
import { uniqueMatch } from '../support/demoCatalog.js'
import { expect, test } from '../support/fixture.js'
import {
  competitionRow,
  openCompetitionByName,
  openTournamentByName,
  tournamentRow,
} from '../support/navigation.js'
import { loginAsRole } from '../support/roleAuth.js'
import { assertUnchanged, playersSnapshot, sportingSnapshot } from '../support/persistence.js'
import { listTournaments } from '../support/reset.js'
import { createPhaseTimer } from '../support/timing.js'
import {
  confirmSinglesRegistration,
  createTournament,
  fillCompetitionForm,
  findSinglesPlayerRow,
  openCreateCompetitionDialog,
  openSinglesRegistration,
  saveCompetition,
} from '../support/tournamentFlow.js'
import { DEFAULT_LOCATION, executionDate } from '../support/ui.js'

const TOURNAMENT = 'C6 Jugadores'
const SINGLES_A = 'C6 Singles A'
const SINGLES_B = 'C6 Singles B'
const LOCATION = DEFAULT_LOCATION
const CATEGORY = 'Primera'
const DUPLICATE_NICKNAME_MESSAGE = 'El apodo ya ha sido registrado.'
const DUPLICATE_REGISTRATION_MESSAGE = 'El jugador ya está inscripto en esta competencia.'

const CREATED = {
  first_name: 'Lina',
  last_name: 'C6Alta',
  nickname: 'c6-lina',
}

const EDITED = {
  first_name: 'Lina',
  last_name: 'C6Editada',
  nickname: 'c6-lina-edit',
}

const DUPLICATE = {
  first_name: 'Nora',
  last_name: 'C6Copia',
  nickname: 'c6-lina-edit',
}

const REGISTERED_EDIT = {
  first_name: 'Lina',
  last_name: 'C6Inscripta',
  nickname: 'c6-lina-edit',
}

const DEMO_PLAYERS = [
  { first_name: 'Carlos', last_name: 'Perez', nickname: 'demo-carlos-perez' },
  { first_name: 'Juan', last_name: 'Gomez', nickname: 'demo-juan-gomez' },
  { first_name: 'Pedro', last_name: 'Ruiz', nickname: 'demo-pedro-ruiz' },
  { first_name: 'Marcos', last_name: 'Diaz', nickname: 'demo-marcos-diaz' },
  { first_name: 'Luis', last_name: 'Lopez', nickname: 'demo-luis-lopez' },
  { first_name: 'Martin', last_name: 'Castro', nickname: 'demo-martin-castro' },
  { first_name: 'Diego', last_name: 'Silva', nickname: 'demo-diego-silva' },
  { first_name: 'Nicolas', last_name: 'Torres', nickname: 'demo-nicolas-torres' },
  { first_name: 'Pablo', last_name: 'Romero', nickname: 'demo-pablo-romero' },
  { first_name: 'Andres', last_name: 'Vega', nickname: 'demo-andres-vega' },
  { first_name: 'Javier', last_name: 'Soto', nickname: 'demo-javier-soto' },
  { first_name: 'Tomas', last_name: 'Herrera', nickname: 'demo-tomas-herrera' },
  { first_name: 'Hernan', last_name: 'Molina', nickname: 'demo-hernan-molina' },
  { first_name: 'Felipe', last_name: 'Rios', nickname: 'demo-felipe-rios' },
  { first_name: 'Sergio', last_name: 'Aguilar', nickname: 'demo-sergio-aguilar' },
  { first_name: 'Bruno', last_name: 'Medina', nickname: 'demo-bruno-medina' },
]

const COMPETITION_FORM = {
  category: CATEGORY,
  type: 'singles',
  format: 'groups_knockout',
  pointsPerSet: '11',
  qualifiedPerGroup: '2',
  thirdPlace: 'playoff',
  bestOf: { groupStage: '3', knockoutStage: '3', semifinal: '3', final: '3' },
}

function fullName(player) {
  return `${player.first_name} ${player.last_name}`
}

function playerRow(page, name) {
  return page.getByRole('row').filter({
    has: page.getByRole('cell', { name, exact: true }),
  })
}

async function waitForPlayersList(page) {
  await expect(page.getByRole('heading', { name: 'Jugadores', exact: true })).toBeVisible()
  await expect(page.getByText('Cargando jugadores...')).toHaveCount(0)
  await expect(
    page.getByRole('table').or(page.getByText('No se encontraron jugadores con los filtros actuales.')),
  ).toBeVisible()
}

async function openPlayers(page) {
  await page.getByRole('complementary').getByRole('navigation').getByRole('link', { name: 'Jugadores', exact: true }).click()
  await waitForPlayersList(page)
}

async function openTournaments(page) {
  await page.getByRole('complementary').getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
}

async function searchPlayers(page, { query, category } = {}) {
  if (query !== undefined) {
    await page.getByLabel('Buscar jugador').fill(query)
  }

  if (category !== undefined) {
    await page.getByLabel('Categoría').selectOption(category === '' ? { label: 'Todas' } : { label: category })
  }

  await expect(page.getByLabel('Club')).toHaveValue('')
  await page.getByRole('button', { name: 'Buscar', exact: true }).click()
  await waitForPlayersList(page)
}

async function fillPlayerForm(page, player, { category } = {}) {
  await page.locator('#first_name').fill(player.first_name)
  await page.locator('#last_name').fill(player.last_name)
  await page.locator('#nickname').fill(player.nickname)

  if (category) {
    await expect(page.locator('#category_id option', { hasText: category })).toHaveCount(1)
    await page.locator('#category_id').selectOption({ label: category })
  }
}

async function expectCategoryPrimera(page) {
  await expect(page.locator('#category_id option', { hasText: CATEGORY })).toHaveCount(1)
  await expect(page.locator('#category_id option:checked')).toHaveText(CATEGORY)
}

async function expectListedPlayer(page, player) {
  const row = playerRow(page, fullName(player))
  await expect(row).toHaveCount(1)
  await expect(row.getByRole('cell').nth(1)).toHaveText(player.nickname)
  await expect(row.getByRole('cell').nth(2)).toHaveText(CATEGORY)
  await expect(row.getByRole('cell').nth(3)).toHaveText('Sin club')
  await expect(row.getByText('Activo', { exact: true })).toBeVisible()
  return row
}

async function openPlayerEdit(page, player) {
  const row = await expectListedPlayer(page, player)
  await row.getByRole('link', { name: 'Editar' }).click()
  await expect(page.getByRole('heading', { name: fullName(player), exact: true })).toBeVisible()
  await expect(page.locator('#first_name')).toHaveValue(player.first_name)
  await expect(page.locator('#last_name')).toHaveValue(player.last_name)
  await expect(page.locator('#nickname')).toHaveValue(player.nickname)
  await expectCategoryPrimera(page)
}

async function listPlayers(page, query) {
  const path = query
    ? `/players?include_inactive=1&q=${encodeURIComponent(query)}`
    : '/players?include_inactive=1&sort=id'
  const response = await apiRequest(page, { path, expectedStatus: 200 })
  return collectionData(response.body)
}

async function playerByNickname(page, nickname) {
  return uniqueMatch(await listPlayers(page, nickname), (player) => player.nickname === nickname, `el jugador ${nickname}`)
}

async function playerShow(page, id) {
  const response = await apiRequest(page, { path: `/players/${id}`, expectedStatus: 200 })
  return response.body?.data ?? response.body
}

async function categoryByName(page, name) {
  const response = await apiRequest(page, { path: '/categories', expectedStatus: 200 })
  return uniqueMatch(collectionData(response.body), (item) => item.name === name, `la categoría ${name}`)
}

async function tournamentByName(page, name) {
  const response = await apiRequest(page, { path: '/tournaments', expectedStatus: 200 })
  return uniqueMatch(collectionData(response.body), (item) => item.name === name, `el torneo ${name}`)
}

async function competitionByName(page, tournamentId, name) {
  const response = await apiRequest(page, {
    path: `/tournaments/${tournamentId}/competitions`,
    expectedStatus: 200,
  })

  return uniqueMatch(
    collectionData(response.body),
    (item) => item.name === name && Number(item.tournament_id) === Number(tournamentId),
    `la competencia ${name}`,
  )
}

function expectPersistedPlayer(player, expected, playerId, categoryId) {
  expect(Number(player.id)).toBe(Number(playerId))
  expect(player.first_name).toBe(expected.first_name)
  expect(player.last_name).toBe(expected.last_name)
  expect(player.nickname).toBe(expected.nickname)
  expect(Number(player.category_id)).toBe(Number(categoryId))
  expect(player.category?.name).toBe(CATEGORY)
  expect(player.club_id).toBeNull()
  expect(player.active).toBe(true)
}

function expectDemoPlayers(snapshot) {
  expect(snapshot).toHaveLength(16)

  for (const expected of DEMO_PLAYERS) {
    const player = uniqueMatch(snapshot, (item) => item.nickname === expected.nickname, expected.nickname)
    expect(player.first_name).toBe(expected.first_name)
    expect(player.last_name).toBe(expected.last_name)
    expect(player.active).toBe(true)
  }
}

function expectSingleRegistration(state, playerId, displayName) {
  expect(state.entries).toHaveLength(1)
  expect(state.members).toHaveLength(1)
  expect(Number(state.members[0].player_id)).toBe(Number(playerId))
  expect(state.members[0].display_name).toBe(displayName)
  expect(playerRegistered(state, displayName)).toBe(true)
  expect(playerRegistered(state, 'Carlos Perez')).toBe(false)
}

async function openCompetitionRegistrations(page, competitionName) {
  await page.getByRole('button', { name: /Participantes/ }).click()
  const listed = page.getByRole('dialog', { name: 'Jugadores inscriptos' })
  await listed.getByRole('link', { name: 'Gestionar inscripciones' }).click()
  await expect(
    page.getByRole('heading', { name: `Jugadores inscriptos - ${competitionName}`, exact: true }),
  ).toBeVisible()
}

async function expectRegisteredName(page, player) {
  await expect(page.locator('article')).toHaveCount(1)
  await expect(page.getByText(fullName(player), { exact: true })).toBeVisible()
  await expect(page.getByText(`Apodo: ${player.nickname}`, { exact: true })).toBeVisible()
}

async function createSinglesCompetition(page, name) {
  const dialog = await openCreateCompetitionDialog(page)
  await fillCompetitionForm(dialog, { ...COMPETITION_FORM, name })
  await saveCompetition(dialog)
  await expect(competitionRow(page, name)).toHaveCount(1)
}

test('C6: gestión de jugadores e inscripción duplicada', async ({ page, diagnostics }) => {
  const allocation = watchAllocationTraffic(page)
  const { phase, finish } = createPhaseTimer('C6')
  const date = executionDate()
  let playerId = null
  let categoryId = null
  let demoPlayers = null
  let tournamentId = null
  let competitionAId = null
  let competitionBId = null
  let entryAId = null
  let entryBId = null

  await phase('precondiciones y autenticación organizer', async () => {
    const profile = await loginAsRole(page, 'organizer')
    await page.getByRole('complementary').getByRole('navigation').getByRole('link', { name: 'Torneos', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Torneos', exact: true })).toBeVisible()
    expect(profile?.capabilities?.table_allocation_enabled).toBe(false)
    expect(profile?.permissions).toEqual(expect.arrayContaining(['players.manage', 'registrations.manage']))
    await expect(page.getByRole('link', { name: 'Mesas en juego', exact: true })).toHaveCount(0)

    const catalog = await listTournaments()
    expect(catalog.database).toBe('tdm_e2e')
    expect(catalog.names).toContain('Torneo Demo TDM')
    expect(catalog.names).not.toContain(TOURNAMENT)

    demoPlayers = await playersSnapshot(page)
    expectDemoPlayers(demoPlayers)

    const clubs = collectionData((await apiRequest(page, { path: '/clubs', expectedStatus: 200 })).body)
    expect(clubs).toEqual([])

    categoryId = (await categoryByName(page, CATEGORY)).id
    expect(Number(categoryId)).toBeGreaterThan(0)

    await openPlayers(page)
    await expect(page.getByRole('link', { name: 'Nuevo jugador' })).toBeVisible()
    await searchPlayers(page, { query: 'Perez', category: '' })
    await expect(page.getByRole('cell', { name: 'Carlos Perez', exact: true })).toBeVisible()
  })

  await phase('alta de jugador con categoría Primera', async () => {
    await page.getByRole('link', { name: 'Nuevo jugador' }).click()
    await expect(page.getByRole('heading', { name: 'Nuevo jugador', exact: true })).toBeVisible()
    await fillPlayerForm(page, CREATED, { category: CATEGORY })
    await expectCategoryPrimera(page)
    await page.getByRole('button', { name: 'Crear jugador' }).click()
    await waitForPlayersList(page)
    await expectListedPlayer(page, CREATED)

    const created = await playerByNickname(page, CREATED.nickname)
    playerId = created.id
    expectPersistedPlayer(await playerShow(page, playerId), CREATED, playerId, categoryId)
    expect(await playersSnapshot(page)).toHaveLength(17)
    expectDemoPlayers((await playersSnapshot(page)).filter((player) => demoPlayers.some((demo) => demo.id === player.id)))
  })

  await phase('búsqueda por apodo, apellido y categoría', async () => {
    await searchPlayers(page, { query: CREATED.nickname, category: '' })
    await expectListedPlayer(page, CREATED)
    await expect(playerRow(page, 'Carlos Perez')).toHaveCount(0)

    await searchPlayers(page, { query: CREATED.last_name })
    await expectListedPlayer(page, CREATED)
    await expect(playerRow(page, 'Carlos Perez')).toHaveCount(0)

    await searchPlayers(page, { query: CREATED.nickname, category: CATEGORY })
    await expectListedPlayer(page, CREATED)

    await searchPlayers(page, { category: 'Segunda' })
    await expect(playerRow(page, fullName(CREATED))).toHaveCount(0)
  })

  await phase('edición y persistencia tras recarga', async () => {
    await searchPlayers(page, { query: CREATED.nickname, category: CATEGORY })
    await openPlayerEdit(page, CREATED)
    await page.locator('#last_name').fill(EDITED.last_name)
    await page.locator('#nickname').fill(EDITED.nickname)
    await expectCategoryPrimera(page)
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await waitForPlayersList(page)

    await page.reload()
    await waitForPlayersList(page)
    await searchPlayers(page, { query: EDITED.nickname, category: '' })
    await expectListedPlayer(page, EDITED)
    await expect(playerRow(page, fullName(CREATED))).toHaveCount(0)

    await openPlayerEdit(page, EDITED)
    await page.getByRole('button', { name: 'Cancelar' }).click()
    await waitForPlayersList(page)

    const edited = await playerByNickname(page, EDITED.nickname)
    expect(Number(edited.id)).toBe(Number(playerId))
    expectPersistedPlayer(await playerShow(page, playerId), EDITED, playerId, categoryId)
  })

  await phase('rechazo de apodo duplicado', async () => {
    const before = await playersSnapshot(page)
    diagnostics.allowExpectedHttpRejection({
      method: 'POST',
      status: 422,
      path: '/api/v1/players',
      reason: 'apodo duplicado',
    })

    await page.getByRole('link', { name: 'Nuevo jugador' }).click()
    await expect(page.getByRole('heading', { name: 'Nuevo jugador', exact: true })).toBeVisible()
    await fillPlayerForm(page, DUPLICATE, { category: CATEGORY })
    await page.getByRole('button', { name: 'Crear jugador' }).click()
    await expect(page.getByRole('heading', { name: 'Nuevo jugador', exact: true })).toBeVisible()
    await expect(page.locator('form').getByText(DUPLICATE_NICKNAME_MESSAGE, { exact: true })).toBeVisible()
    await expect(page.getByText(DUPLICATE_NICKNAME_MESSAGE, { exact: true })).toHaveCount(2)

    await page.getByRole('button', { name: 'Cancelar' }).click()
    await waitForPlayersList(page)
    await searchPlayers(page, { query: DUPLICATE.last_name, category: '' })
    await expect(page.getByText('No se encontraron jugadores con los filtros actuales.')).toBeVisible()

    const after = await playersSnapshot(page)
    assertUnchanged(before, after, 'el padrón de jugadores')
    expect(after).toHaveLength(17)
    expect(after.filter((player) => player.last_name === DUPLICATE.last_name)).toEqual([])
    expect(after.filter((player) => player.nickname === EDITED.nickname)).toHaveLength(1)
    expect(Number((await playerByNickname(page, EDITED.nickname)).id)).toBe(Number(playerId))
    expectPersistedPlayer(await playerShow(page, playerId), EDITED, playerId, categoryId)
  })

  await phase('inscripción en C6 Singles A', async () => {
    await openTournaments(page)
    await createTournament(page, { name: TOURNAMENT, location: LOCATION, date })
    await expect(tournamentRow(page, TOURNAMENT)).toHaveCount(1)
    await openTournamentByName(page, TOURNAMENT)
    await createSinglesCompetition(page, SINGLES_A)
    await openCompetitionByName(page, SINGLES_A)

    const dialog = await openSinglesRegistration(page, SINGLES_A)
    const row = await findSinglesPlayerRow(dialog, fullName(EDITED))
    await expect(row.getByText('Disponible', { exact: true })).toBeVisible()
    await expect(row.getByRole('checkbox')).toBeEnabled()
    await row.getByRole('checkbox').check()
    await confirmSinglesRegistration(dialog)
    await expectRegisteredName(page, EDITED)

    const tournament = await tournamentByName(page, TOURNAMENT)
    tournamentId = tournament.id
    const competitionA = await competitionByName(page, tournamentId, SINGLES_A)
    competitionAId = competitionA.id

    const state = await readCompetitionIsolationState(TOURNAMENT, SINGLES_A)
    expectSingleRegistration(state, playerId, fullName(EDITED))
    entryAId = state.entries[0].id
    expectPersistedPlayer(await playerShow(page, playerId), EDITED, playerId, categoryId)
  })

  await phase('prevención de inscripción duplicada', async () => {
    await page.getByRole('button', { name: 'Inscripción', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Inscribir jugadores' })
    await expect(dialog).toBeVisible()
    const row = await findSinglesPlayerRow(dialog, fullName(EDITED))
    await expect(row.getByText('Ya inscripto', { exact: true })).toBeVisible()
    await expect(row.getByRole('checkbox')).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Confirmar inscripción' })).toBeDisabled()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await expectRegisteredName(page, EDITED)

    const beforePlayers = await playersSnapshot(page)
    const beforeSport = await sportingSnapshot(TOURNAMENT, SINGLES_A)
    const beforeState = await readCompetitionIsolationState(TOURNAMENT, SINGLES_A)

    const rejected = await apiRequest(page, {
      method: 'POST',
      path: `/competitions/${competitionAId}/registrations`,
      data: { player_id: playerId },
      expectedStatus: 422,
    })
    expect(rejected.body?.errors?.player_id?.[0]).toBe(DUPLICATE_REGISTRATION_MESSAGE)

    assertUnchanged(beforePlayers, await playersSnapshot(page), 'el padrón de jugadores')
    assertUnchanged(beforeSport, await sportingSnapshot(TOURNAMENT, SINGLES_A), 'las inscripciones de C6 Singles A')
    const afterState = await readCompetitionIsolationState(TOURNAMENT, SINGLES_A)
    expectSingleRegistration(afterState, playerId, fullName(EDITED))
    expect(afterState.entries[0].id).toBe(entryAId)
    expect(beforeState.entries).toHaveLength(1)
  })

  await phase('inscripción en C6 Singles B', async () => {
    await openTournaments(page)
    await openTournamentByName(page, TOURNAMENT)
    await createSinglesCompetition(page, SINGLES_B)
    await openCompetitionByName(page, SINGLES_B)

    const dialog = await openSinglesRegistration(page, SINGLES_B)
    const row = await findSinglesPlayerRow(dialog, fullName(EDITED))
    await expect(row.getByText('Disponible', { exact: true })).toBeVisible()
    await expect(row.getByText('Ya inscripto', { exact: true })).toHaveCount(0)
    await expect(row.getByRole('checkbox')).toBeEnabled()
    await row.getByRole('checkbox').check()
    await confirmSinglesRegistration(dialog)
    await expectRegisteredName(page, EDITED)

    const competitionB = await competitionByName(page, tournamentId, SINGLES_B)
    competitionBId = competitionB.id
    expect(Number(competitionBId)).not.toBe(Number(competitionAId))

    const stateB = await readCompetitionIsolationState(TOURNAMENT, SINGLES_B)
    expectSingleRegistration(stateB, playerId, fullName(EDITED))
    entryBId = stateB.entries[0].id
    expect(entryBId).not.toBe(entryAId)

    const stateA = await readCompetitionIsolationState(TOURNAMENT, SINGLES_A)
    expectSingleRegistration(stateA, playerId, fullName(EDITED))
    expect(stateA.entries[0].id).toBe(entryAId)
    expectPersistedPlayer(await playerShow(page, playerId), EDITED, playerId, categoryId)
  })

  await phase('edición posterior a las inscripciones, integridad y persistencia', async () => {
    await openPlayers(page)
    await searchPlayers(page, { query: EDITED.nickname, category: '' })
    await openPlayerEdit(page, EDITED)
    await page.locator('#last_name').fill(REGISTERED_EDIT.last_name)
    await expectCategoryPrimera(page)
    await page.getByRole('button', { name: 'Guardar cambios' }).click()
    await waitForPlayersList(page)

    await page.reload()
    await waitForPlayersList(page)
    await searchPlayers(page, { query: REGISTERED_EDIT.nickname, category: CATEGORY })
    await expectListedPlayer(page, REGISTERED_EDIT)
    await openPlayerEdit(page, REGISTERED_EDIT)
    await page.getByRole('button', { name: 'Cancelar' }).click()
    await waitForPlayersList(page)

    expect(Number((await playerByNickname(page, REGISTERED_EDIT.nickname)).id)).toBe(Number(playerId))
    expectPersistedPlayer(await playerShow(page, playerId), REGISTERED_EDIT, playerId, categoryId)

    const stateA = await readCompetitionIsolationState(TOURNAMENT, SINGLES_A)
    const stateB = await readCompetitionIsolationState(TOURNAMENT, SINGLES_B)
    expectSingleRegistration(stateA, playerId, fullName(REGISTERED_EDIT))
    expectSingleRegistration(stateB, playerId, fullName(REGISTERED_EDIT))
    expect(stateA.entries[0].id).toBe(entryAId)
    expect(stateB.entries[0].id).toBe(entryBId)

    await openTournaments(page)
    await openTournamentByName(page, TOURNAMENT)
    await openCompetitionByName(page, SINGLES_A)
    await openCompetitionRegistrations(page, SINGLES_A)
    await expectRegisteredName(page, REGISTERED_EDIT)
    await expect(page.getByText(fullName(EDITED), { exact: true })).toHaveCount(0)

    await page.reload()
    await expect(
      page.getByRole('heading', { name: `Jugadores inscriptos - ${SINGLES_A}`, exact: true }),
    ).toBeVisible()
    await expectRegisteredName(page, REGISTERED_EDIT)

    await openTournaments(page)
    await openTournamentByName(page, TOURNAMENT)
    await openCompetitionByName(page, SINGLES_B)
    await openCompetitionRegistrations(page, SINGLES_B)
    await expectRegisteredName(page, REGISTERED_EDIT)

    await page.reload()
    await expect(
      page.getByRole('heading', { name: `Jugadores inscriptos - ${SINGLES_B}`, exact: true }),
    ).toBeVisible()
    await expectRegisteredName(page, REGISTERED_EDIT)

    const afterDemo = (await playersSnapshot(page)).filter((player) =>
      demoPlayers.some((demo) => demo.id === player.id),
    )
    expect(afterDemo).toEqual(demoPlayers)
    expectDemoPlayers(afterDemo)
    expect(await playersSnapshot(page)).toHaveLength(17)
    expect((await playersSnapshot(page)).filter((player) => player.last_name === DUPLICATE.last_name)).toEqual([])
    expect(Number(competitionAId)).toBeGreaterThan(0)
    expect(Number(competitionBId)).toBeGreaterThan(0)

    expect(allocation.hits).toEqual([])
    diagnostics.expectClean()
  })

  await finish()
})
