import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { buildTournamentPayload } from './buildTournamentPayload.js'

const form = {
  name: 'Apertura',
  location: 'Club Central',
  start_date: '2026-08-01',
  end_date: '2026-08-10',
  status: 'draft',
}

describe('buildTournamentPayload', () => {
  it('incluye el estado al editar un torneo abierto', () => {
    assert.deepEqual(buildTournamentPayload(form), {
      name: 'Apertura',
      location: 'Club Central',
      start_date: '2026-08-01',
      end_date: '2026-08-10',
      status: 'draft',
    })
  })

  it('omite el estado cuando el torneo está finalizado', () => {
    assert.deepEqual(
      buildTournamentPayload(
        { ...form, status: 'finished' },
        { includeStatus: false },
      ),
      {
        name: 'Apertura',
        location: 'Club Central',
        start_date: '2026-08-01',
        end_date: '2026-08-10',
      },
    )
  })

  it('omite la fecha de fin vacía y conserva el estado de un torneo abierto', () => {
    assert.deepEqual(
      buildTournamentPayload({ ...form, end_date: '', status: 'in_progress' }),
      {
        name: 'Apertura',
        location: 'Club Central',
        start_date: '2026-08-01',
        status: 'in_progress',
      },
    )
  })
})
