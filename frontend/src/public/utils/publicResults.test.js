import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  isPublicResultsPayload,
  positionLabel,
  presentPublicResults,
  publishedName,
} from './publicResults.js'

const person = (entryId, displayName) => ({ entry_id: entryId, display_name: displayName })

const row = (entryId, position, rangeEnd = position) => ({
  entry_id: entryId,
  position,
  position_range_end: rangeEnd,
  tied: position !== rangeEnd,
})

function official({
  mode = 'playoff',
  label = 'Partido por tercer puesto',
  participants,
  podium,
  standings,
} = {}) {
  return {
    available: true,
    third_place_mode: { code: mode, label },
    participants,
    podium,
    standings,
  }
}

const four = [
  person(1, 'Ana López'),
  person(2, 'Bruno Díaz'),
  person(3, 'Carla Ruiz'),
  person(4, 'Diego Sosa'),
]

describe('presentPublicResults', () => {
  it('arma el podio individual y deja el cuarto puesto en la clasificación', () => {
    const view = presentPublicResults(official({
      participants: four,
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 3,
        third_place_entry_ids: [2],
        fourth_place_entry_id: 4,
      },
      standings: [row(1, 1), row(3, 2), row(2, 3), row(4, 4)],
    }), 'singles')

    assert.equal(view.available, true)
    assert.equal('headline' in view, false)
    assert.deepEqual(view.standings.map((item) => item.bandStart), [false, false, false, false])
    assert.equal(view.podium.champion.text, 'Ana López')
    assert.equal(view.podium.runnerUp.text, 'Carla Ruiz')
    assert.deepEqual(view.podium.thirds.map((item) => item.text), ['Bruno Díaz'])
    assert.equal(view.podium.shared, false)
    assert.equal(view.podium.fourth, undefined)
    assert.deepEqual(view.standings.map((item) => [item.label, item.tone]), [
      ['1.º', 'gold'],
      ['2.º', 'silver'],
      ['3.º', 'bronze'],
      ['4.º', ''],
    ])
  })

  it('muestra los dos terceros con la misma jerarquía y sin cuarto en el podio', () => {
    const view = presentPublicResults(official({
      mode: 'shared',
      label: 'Compartido',
      participants: four,
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 3,
        third_place_entry_ids: [4, 2],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(3, 2), row(2, 3, 4), row(4, 3, 4)],
    }), 'singles')

    assert.equal(view.podium.shared, true)
    assert.deepEqual(view.podium.thirds.map((item) => item.entryId), [4, 2])
    assert.deepEqual(view.standings.map((item) => item.label), ['1.º', '2.º', '3.º–4.º', '3.º–4.º'])
    assert.deepEqual(view.standings.map((item) => item.tone), ['gold', 'silver', 'bronze', 'bronze'])
    assert.deepEqual(view.standings.map((item) => item.bandStart), [false, false, true, false])
  })

  it('no inventa tercer puesto cuando el contrato no lo publica', () => {
    const none = presentPublicResults(official({
      mode: 'none',
      label: 'Sin tercer puesto',
      participants: four,
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 3,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(3, 2), row(2, 3, 4), row(4, 3, 4)],
    }), 'singles')
    const two = presentPublicResults(official({
      mode: 'playoff',
      participants: [person(1, 'Ana López'), person(2, 'Bruno Díaz')],
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 2,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(2, 2)],
    }), 'singles')
    const bye = presentPublicResults(official({
      mode: 'shared',
      participants: [person(1, 'Ana López'), person(2, 'Bruno Díaz'), person(3, 'Carla Ruiz')],
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 2,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(2, 2), row(3, 3, 4)],
    }), 'singles')

    assert.deepEqual(none.podium.thirds, [])
    assert.equal(none.standings[2].label, '3.º–4.º')
    assert.equal(none.standings[2].tone, '')
    assert.equal(none.standings[2].tied, true)
    assert.equal('headline' in two, false)
    assert.deepEqual(bye.standings.map((item) => item.bandStart), [false, false, true])
    assert.deepEqual(two.podium.thirds, [])
    assert.equal(two.standings.length, 2)
    assert.equal(bye.standings[2].label, '3.º–4.º')
    assert.equal(bye.standings[2].tone, '')
    assert.equal(bye.podium.thirds.length, 0)
  })

  it('no trata una posición 3 de la clasificación como tercer puesto', () => {
    const view = presentPublicResults(official({
      mode: 'shared',
      participants: four,
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 2,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(2, 2), row(3, 3), row(4, 4)],
    }), 'singles')

    assert.equal(view.standings[2].label, '3.º')
    assert.equal(view.standings[2].tone, '')
    assert.equal(view.podium.thirds.length, 0)
  })

  it('conserva las bandas y el orden publicado', () => {
    const names = Array.from({ length: 16 }, (_, index) => person(index + 1, `Zeta ${String(index + 1).padStart(2, '0')}`))
    const standings = [
      row(16, 1),
      row(15, 2),
      row(14, 3),
      row(13, 4),
      ...[12, 11, 10, 9].map((id) => row(id, 5, 8)),
      ...[8, 7, 6, 5, 4, 3, 2, 1].map((id) => row(id, 9, 16)),
    ]
    const view = presentPublicResults(official({
      participants: names,
      podium: {
        champion_entry_id: 16,
        runner_up_entry_id: 15,
        third_place_entry_ids: [14],
        fourth_place_entry_id: 13,
      },
      standings,
    }), 'singles')
    const wide = [row(1, 17, 32)]

    assert.deepEqual(view.standings.map((item) => item.entryId), standings.map((item) => item.entry_id))
    assert.equal(view.standings[4].label, '5.º–8.º')
    assert.equal(view.standings[8].label, '9.º–16.º')
    assert.equal(view.standings[4].tone, '')
    assert.equal(positionLabel(17, 32), '17.º–32.º')
    assert.equal(positionLabel(wide[0].position, wide[0].position_range_end), '17.º–32.º')
    assert.deepEqual(
      view.standings.map((item, index) => (item.bandStart ? index : null)).filter((index) => index !== null),
      [4, 8],
    )
  })

  it('marca el cambio de banda sin alterar filas, rangos ni orden', () => {
    const five = [...four, person(5, 'Elena Paz')]
    const standings = [row(1, 1), row(3, 2), row(2, 3, 4), row(4, 3, 4), row(5, 5)]
    const view = presentPublicResults(official({
      mode: 'shared',
      label: 'Compartido',
      participants: five,
      podium: {
        champion_entry_id: 1,
        runner_up_entry_id: 3,
        third_place_entry_ids: [2, 4],
        fourth_place_entry_id: null,
      },
      standings,
    }), 'singles')

    assert.deepEqual(view.standings.map((item) => item.entryId), [1, 3, 2, 4, 5])
    assert.deepEqual(view.standings.map((item) => item.label), ['1.º', '2.º', '3.º–4.º', '3.º–4.º', '5.º'])
    assert.deepEqual(view.standings.map((item) => item.bandStart), [false, false, true, false, true])
  })

  it('conserva dobles, el orden del nombre publicado y los textos largos', () => {
    const pair = 'Valentina Fernández del Valle / Martina Alonso de los Ríos'
    const other = 'Sofía Benítez Ñandú / Lucía Castro'
    const view = presentPublicResults(official({
      mode: 'none',
      participants: [person(9, pair), person(4, other)],
      podium: {
        champion_entry_id: 9,
        runner_up_entry_id: 4,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(9, 1), row(4, 2)],
    }), 'doubles')

    assert.equal(view.standings.length, 2)
    assert.equal(view.podium.champion.text, pair)
    assert.deepEqual(view.podium.champion.parts, [
      'Valentina Fernández del Valle',
      'Martina Alonso de los Ríos',
    ])
    assert.equal(publishedName(other).parts[0], 'Sofía Benítez Ñandú')
    assert.equal(view.standings[0].text, pair)
    assert.equal(view.standings[0].text.includes('…'), false)
  })

  it('rechaza referencias que el catálogo no publica', () => {
    const missing = official({
      participants: four,
      podium: {
        champion_entry_id: 99,
        runner_up_entry_id: 3,
        third_place_entry_ids: [],
        fourth_place_entry_id: null,
      },
      standings: [row(1, 1), row(3, 2), row(2, 3), row(4, 4)],
    })
    const closed = {
      available: false,
      third_place_mode: null,
      participants: [],
      podium: null,
      standings: [],
    }
    const partial = { ...closed, standings: [row(1, 1)] }

    assert.equal(isPublicResultsPayload(missing), false)
    assert.equal(presentPublicResults(missing, 'singles'), null)
    assert.equal(isPublicResultsPayload(closed), true)
    assert.deepEqual(presentPublicResults(closed, 'singles'), { available: false })
    assert.equal(isPublicResultsPayload(partial), false)
    assert.equal(presentPublicResults({ available: true }, 'singles'), null)
  })
})
