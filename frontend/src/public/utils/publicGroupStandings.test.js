import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { presentPublicGroupStandings, standingsCoverParticipants } from './publicGroupStandings.js'

const ana = { entry_id: 1, display_name: 'Ana García', status: { code: 'active', label: 'Activo' } }
const beto = { entry_id: 2, display_name: 'Beto López', status: { code: 'withdrawn', label: 'Retirado' } }
const ciro = { entry_id: 3, display_name: 'Ciro Rival', status: { code: 'disqualified', label: 'Descalificado' } }
const pair = {
  entry_id: 8,
  display_name: 'Valentina Fernández del Valle / Martina Alonso de los Ríos',
  status: { code: 'active', label: 'Activo' },
}

function row(overrides = {}) {
  return {
    entry_id: 1,
    position: 1,
    played: 1,
    won: 1,
    lost: 0,
    eligible_for_qualification: true,
    qualification: 'pending',
    ...overrides,
  }
}

function presented(rows, participants = [ana, beto, ciro, pair], standings = {}) {
  return presentPublicGroupStandings({
    participants,
    standings: { provisional: false, pending_tiebreak: false, qualified_per_group: 2, rows, ...standings },
  })
}

describe('presentPublicGroupStandings', () => {
  it('resuelve singles, dobles, nombres extensos y referencias ausentes', () => {
    const view = presented([
      row({ entry_id: 1, qualification: 'qualified' }),
      row({ entry_id: 8, position: 2, qualification: 'not_qualified' }),
      row({ entry_id: 99, position: 3, qualification: 'pending' }),
    ])

    assert.deepEqual(view.rows.map((item) => item.name), [
      'Ana García',
      'Valentina Fernández del Valle / Martina Alonso de los Ríos',
      '—',
    ])
    assert.equal(view.rows[1].qualification, 'No clasificado')
  })

  it('muestra retirado o descalificado una sola vez y no elegible si no hay participante', () => {
    const view = presented([
      row({ entry_id: 2, qualification: 'ineligible' }),
      row({ entry_id: 3, position: 2, qualification: 'ineligible' }),
      row({ entry_id: 99, position: 3, qualification: 'ineligible', eligible_for_qualification: false }),
    ])

    assert.deepEqual(view.rows.map((item) => item.qualification), ['Retirado', 'Descalificado', 'No elegible'])
    assert.deepEqual(view.rows.map((item) => item.tone), ['withdrawn', 'disqualified', 'ineligible'])
  })

  it('conserva el orden y las estadísticas, incluido el cero', () => {
    const view = presented([
      row({ entry_id: 3, position: 2, played: 0, won: 0, lost: 0, qualification: 'qualified' }),
      row({ entry_id: 1, position: 1, played: 3, won: 2, lost: 1, qualification: 'not_qualified' }),
    ])

    assert.deepEqual(view.rows.map((item) => [item.position, item.name, item.played, item.won, item.lost]), [
      ['2', 'Ciro Rival', '0', '0', '0'],
      ['1', 'Ana García', '3', '2', '1'],
    ])
    assert.equal(view.rows[0].qualification, 'Clasificado')
    assert.equal(view.rows[1].qualification, 'No clasificado')
  })

  it('no convierte una posición nula o inválida en cero ni completa estadísticas ausentes', () => {
    const view = presented([
      row({ position: null, played: null, won: undefined, lost: -1 }),
      row({ entry_id: 2, position: 0, played: 1.5, won: '2', lost: 0, qualification: 'pending' }),
    ])

    assert.deepEqual(view.rows.map((item) => [item.position, item.played, item.won, item.lost]), [
      ['—', '—', '—', '—'],
      ['—', '—', '—', '0'],
    ])
  })

  it('traduce los seis códigos y omite un código desconocido', () => {
    const view = presented([
      row({ qualification: 'pending' }),
      row({ entry_id: 2, qualification: 'qualifying_zone' }),
      row({ entry_id: 3, qualification: 'pending_tiebreak' }),
      row({ entry_id: 8, qualification: 'qualified' }),
      row({ entry_id: 1, qualification: 'not_qualified' }),
      row({ entry_id: 2, qualification: 'ineligible' }),
      row({ entry_id: 3, qualification: 'otro' }),
    ])

    assert.deepEqual(view.rows.map((item) => item.qualification), [
      'Por definir',
      'Zona de clasificación',
      'Desempate pendiente',
      'Clasificado',
      'No clasificado',
      'Retirado',
      '',
    ])
  })

  it('no infiere la clasificación desde la posición ni desde los cupos', () => {
    const view = presented(
      [row({ position: 1, qualification: 'not_qualified' })],
      [ana],
      { qualified_per_group: 4 },
    )

    assert.equal(view.rows[0].qualification, 'No clasificado')
    assert.equal(view.notices.includes('Clasificación definida.'), true)
  })

  it('anuncia la tabla provisoria y el desempate sin dar la clasificación por cerrada', () => {
    const provisional = presented(
      [row({ qualification: 'qualifying_zone' }), row({ entry_id: 2, qualification: 'pending' })],
      [ana, beto],
      { provisional: true, pending_tiebreak: true },
    )

    assert.deepEqual(provisional.notices, ['Tabla provisoria.', 'Hay un desempate pendiente.'])
  })

  it('puede marcar la clasificación definida junto con un desempate pendiente', () => {
    const view = presented(
      [
        row({ qualification: 'qualified' }),
        row({ entry_id: 2, qualification: 'qualified' }),
        row({ entry_id: 3, qualification: 'qualified' }),
      ],
      [ana, beto, ciro],
      { pending_tiebreak: true },
    )

    assert.deepEqual(view.notices, ['Clasificación definida.', 'Hay un desempate pendiente.'])
  })

  it('no da por definida una tabla vacía ni una tabla cerrada con filas por definir', () => {
    const empty = presented([])
    const stale = presented([row({ qualification: 'pending' })], [ana], { provisional: false })

    assert.equal(empty.visible, true)
    assert.equal(empty.isEmpty, true)
    assert.deepEqual(empty.notices, [])
    assert.deepEqual(stale.notices, ['La clasificación todavía no está definida.'])
  })

  it('oculta la sección si no hay participantes ni filas', () => {
    const view = presentPublicGroupStandings({ participants: [], standings: { rows: [] } })

    assert.equal(view.visible, false)
    assert.deepEqual(view.notices, [])
  })

  it('con todas las filas inelegibles no etiqueta a nadie como clasificado', () => {
    const view = presented([
      row({ entry_id: 2, played: 0, won: 0, lost: 0, qualification: 'ineligible' }),
      row({ entry_id: 3, position: 2, played: 0, won: 0, lost: 0, qualification: 'ineligible' }),
    ])

    assert.deepEqual(view.notices, ['Clasificación definida.'])
    assert.equal(view.rows.some((item) => item.qualification === 'Clasificado'), false)
  })

  it('distingue un desempate que cruza el corte, uno interno y uno externo', () => {
    const crossing = presented([
      row({ qualification: 'pending_tiebreak' }),
      row({ entry_id: 2, qualification: 'pending_tiebreak' }),
      row({ entry_id: 3, qualification: 'pending_tiebreak' }),
    ], [ana, beto, ciro], { pending_tiebreak: true })
    const inside = presented([
      row({ qualification: 'qualified' }),
      row({ entry_id: 2, qualification: 'not_qualified' }),
    ], [ana, beto], { pending_tiebreak: true })
    const outside = presented([
      row({ qualification: 'qualified' }),
      row({ entry_id: 2, qualification: 'not_qualified' }),
      row({ entry_id: 3, qualification: 'not_qualified' }),
    ], [ana, beto, ciro], { pending_tiebreak: true })

    assert.deepEqual(crossing.notices, ['Hay un desempate pendiente.'])
    assert.deepEqual(inside.notices, ['Clasificación definida.', 'Hay un desempate pendiente.'])
    assert.deepEqual(outside.notices, ['Clasificación definida.', 'Hay un desempate pendiente.'])
    assert.equal(crossing.rows.every((item) => item.qualification === 'Desempate pendiente'), true)
  })

  it('cubre a los participantes solo cuando cada entry_id coincide una vez', () => {
    const people = [ana, beto, pair]

    assert.equal(standingsCoverParticipants({ participants: people, standings: { rows: [
      { entry_id: 2 },
      { entry_id: 8 },
      { entry_id: 1 },
    ] } }), true)
    assert.equal(standingsCoverParticipants({ participants: people, standings: { rows: [{ entry_id: 1 }, { entry_id: 2 }] } }), false)
    assert.equal(standingsCoverParticipants({ participants: people, standings: { rows: [
      { entry_id: 1 },
      { entry_id: 2 },
      { entry_id: 99 },
    ] } }), false)
    assert.equal(standingsCoverParticipants({ participants: [{ entry_id: null, display_name: 'Ana' }], standings: { rows: [{ entry_id: 1 }] } }), false)
    assert.equal(standingsCoverParticipants({ participants: [], standings: { rows: [] } }), false)
    assert.equal(standingsCoverParticipants({ participants: [ana], standings: { rows: [] } }), false)
  })
})
