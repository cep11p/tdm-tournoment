import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { playerFormInitialValues } from './playerFormInitialValues.js'

describe('playerFormInitialValues', () => {
  it('incluye category_id y club_id actuales para no perderlos al editar', () => {
    assert.deepEqual(
      playerFormInitialValues({
        first_name: 'Lina',
        last_name: 'ReproAlta',
        nickname: 'repro-lina',
        category_id: 1,
        club_id: 4,
        category: { id: 1, name: 'Primera' },
        club: { id: 4, name: 'Club Norte' },
        active: true,
      }),
      {
        first_name: 'Lina',
        last_name: 'ReproAlta',
        nickname: 'repro-lina',
        category_id: 1,
        club_id: 4,
        active: true,
      },
    )
  })

  it('usa el id anidado de categoría y club si falta el campo plano', () => {
    const values = playerFormInitialValues({
      first_name: 'Ana',
      last_name: 'Lopez',
      nickname: null,
      category: { id: 2, name: 'Segunda' },
      club: { id: 7, name: 'Club Sur' },
      active: false,
    })

    assert.equal(values.category_id, 2)
    assert.equal(values.club_id, 7)
    assert.equal(values.nickname, '')
    assert.equal(values.active, false)
  })

  it('deja categoría y club vacíos cuando el jugador no los tiene', () => {
    const values = playerFormInitialValues({
      first_name: 'Sin',
      last_name: 'Datos',
      nickname: null,
      category_id: null,
      club_id: null,
      category: null,
      club: null,
      active: true,
    })

    assert.equal(values.category_id, '')
    assert.equal(values.club_id, '')
  })

  it('devuelve valores vacíos si todavía no hay jugador', () => {
    assert.deepEqual(playerFormInitialValues(null), {
      first_name: '',
      last_name: '',
      nickname: '',
      category_id: '',
      club_id: '',
      active: true,
    })
  })
})
