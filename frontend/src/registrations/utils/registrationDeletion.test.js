import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  assignedRegistrationIds,
  canDeleteRegistration,
  checkedInNames,
  deletionError,
} from './registrationDeletion.js'

describe('Eliminación administrativa de inscripciones', () => {
  const editable = { id: 7, is_structure_editable: true, is_registrations_editable: true }

  it('requiere permiso y una competencia cargada', () => {
    assert.equal(canDeleteRegistration(null, true), false)
    assert.equal(canDeleteRegistration(editable, false), false)
    assert.equal(canDeleteRegistration(editable, true), true)
  })

  for (const lock of [
    { tournament_status: 'finished' },
    { is_structure_editable: false },
    { is_registrations_editable: false },
  ]) {
    it(`respeta el bloqueo informado por la API: ${Object.keys(lock)[0]}`, () => {
      assert.equal(canDeleteRegistration({ ...editable, ...lock }, true), false)
    })
  }

  it('identifica la inscripción asignada sin confundir los IDs del grupo o del jugador', () => {
    const groups = [{ group_players: [{ id: 1, player_id: 2, competition_entry_id: 3 }] }]
    assert.deepEqual(assignedRegistrationIds(groups), new Set([3]))
    assert.deepEqual(assignedRegistrationIds(null), new Set())
  })

  for (const size of [1, 2, 4]) {
    it(`avisa solo sobre acreditaciones de la inscripción seleccionada de ${size} integrante(s)`, () => {
      const members = Array.from({ length: size }, (_, i) => ({
        first_name: 'Ana', last_name: String(i), checked_in: i === 0,
      }))
      const data = { entries: [{ id: 10, members }, { id: 11, members: [{ checked_in: false }] }] }
      assert.deepEqual(checkedInNames(data, 10), ['Ana 0'])
      assert.deepEqual(checkedInNames(data, 11), [])
      assert.equal(checkedInNames(data, 12), null)
    })
  }

  it('distingue permisos, inscripción inexistente y validaciones deportivas', () => {
    assert.match(deletionError({ isForbidden: true }), /permiso/)
    assert.match(deletionError({ response: { status: 403 } }), /permiso/)
    assert.match(deletionError({ response: { status: 404 } }), /ya no está disponible/)
    const data = { errors: { entry: ['Primero quitá la inscripción del grupo.'] } }
    assert.equal(deletionError({ response: { status: 422, data } }), data.errors.entry[0])
    assert.match(deletionError(new Error()), /No se pudo eliminar/)
  })
})
