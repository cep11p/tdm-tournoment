import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { layoutPublicBracket } from './publicBracketTree.js'

function match(round, number, extra = {}) {
  return {
    slot: `main:${round}:${number}`,
    match_number: number,
    source_slots: round === 1 ? [] : [`main:${round - 1}:${number * 2 - 1}`, `main:${round - 1}:${number * 2}`],
    is_bye: false,
    ...extra,
  }
}

function roundsOf(size) {
  const rounds = []
  let count = size / 2
  let round = 1

  while (count >= 1) {
    rounds.push({
      number: round,
      label: `Ronda ${round}`,
      matches: Array.from({ length: count }, (_, index) => match(round, index + 1)),
    })
    count /= 2
    round += 1
  }

  return rounds
}

function slots(columns) {
  return columns.map((column) => column.matches.map((item) => item.match.slot))
}

describe('layoutPublicBracket', () => {
  it('ordena rondas y partidos, y une cada par con su destino', () => {
    const columns = layoutPublicBracket(roundsOf(8).map((round) => ({
      ...round,
      matches: [...round.matches].reverse(),
    })).reverse())

    assert.deepEqual(columns.map((column) => column.number), ['1', '2', '3'])
    assert.deepEqual(slots(columns), [
      ['main:1:1', 'main:1:2', 'main:1:3', 'main:1:4'],
      ['main:2:1', 'main:2:2'],
      ['main:3:1'],
    ])
    assert.deepEqual(columns[0].matches.map((item) => item.linked), [true, true, true, true])
    assert.deepEqual(columns[0].matches.map((item) => item.pairStart), [true, false, true, false])
    assert.deepEqual(columns[1].matches.map((item) => item.linked), [true, true])
    assert.deepEqual(columns[2].matches.map((item) => item.linked), [false])
    assert.equal(columns[2].matches[0].pairStart, false)

    for (const column of columns.slice(0, -1)) {
      for (const item of column.matches.filter((entry) => entry.linked)) {
        const cited = columns
          .flatMap((entry) => entry.matches)
          .some((entry) => entry.match.source_slots?.includes(item.match.slot))

        assert.equal(cited, true)
      }
    }
  })

  it('no dibuja conectores en una llave de dos ni si el par no coincide', () => {
    const single = layoutPublicBracket(roundsOf(2))

    assert.equal(single.length, 1)
    assert.equal(single[0].matches[0].linked, false)
    assert.equal(single[0].matches[0].pairStart, false)

    const broken = roundsOf(4)
    broken[1].matches[0].source_slots = ['main:1:4', 'main:1:3']
    const columns = layoutPublicBracket(broken)

    assert.deepEqual(columns[0].matches.map((item) => item.linked), [false, false])
    assert.equal(columns[0].matches.some((item) => item.pairStart), false)
  })

  it('conserva el casillero de un BYE', () => {
    const rounds = roundsOf(4)
    rounds[0].matches[1].is_bye = true

    const columns = layoutPublicBracket(rounds)

    assert.equal(columns[0].matches[1].match.is_bye, true)
    assert.equal(columns[0].matches[1].match.slot, 'main:1:2')
    assert.equal(columns[0].matches[1].linked, true)
  })
})
