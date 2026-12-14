import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'

import {
  readSectionPreference,
  resolveSectionOpen,
  sectionStorageKey,
  writeSectionPreference,
} from './sectionOpenState.js'

function createMemoryStorage() {
  const data = new Map()

  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null
    },
    setItem(key, value) {
      data.set(key, String(value))
    },
    removeItem(key) {
      data.delete(key)
    },
    clear() {
      data.clear()
    },
  }
}

describe('sectionOpenState', () => {
  beforeEach(() => {
    globalThis.sessionStorage = createMemoryStorage()
  })

  afterEach(() => {
    delete globalThis.sessionStorage
  })

  it('usa el estado inicial cuando no hay preferencia guardada', () => {
    assert.equal(
      resolveSectionOpen({ stored: null, context: 'no_groups', defaultOpen: true }),
      true,
    )
    assert.equal(
      resolveSectionOpen({ stored: null, context: 'no_groups', defaultOpen: false }),
      false,
    )
  })

  it('recupera la preferencia de la misma entidad y contexto', () => {
    writeSectionPreference('competition', 10, 'checkIn', false, 'group_stage_in_progress')

    const stored = readSectionPreference('competition', 10, 'checkIn')

    assert.deepEqual(stored, { open: false, context: 'group_stage_in_progress' })
    assert.equal(
      resolveSectionOpen({
        stored,
        context: 'group_stage_in_progress',
        defaultOpen: true,
      }),
      false,
    )
  })

  it('aísla preferencias entre entidades y tipos de vista', () => {
    writeSectionPreference('competition', 10, 'checkIn', false, 'no_groups')
    writeSectionPreference('competition', 11, 'checkIn', true, 'no_groups')
    writeSectionPreference('group', 10, 'members', false, 'ready')

    assert.equal(readSectionPreference('competition', 10, 'checkIn').open, false)
    assert.equal(readSectionPreference('competition', 11, 'checkIn').open, true)
    assert.equal(readSectionPreference('group', 10, 'members').open, false)
    assert.equal(readSectionPreference('group', 11, 'members'), null)
    assert.equal(
      sectionStorageKey('competition', 10, 'checkIn'),
      'tdm.sectionOpen:competition:10:checkIn',
    )
  })

  it('ignora una preferencia anterior cuando cambia la fase', () => {
    writeSectionPreference('competition', 4, 'groups', false, 'no_groups')

    assert.equal(
      resolveSectionOpen({
        stored: readSectionPreference('competition', 4, 'groups'),
        context: 'group_stage_pending',
        defaultOpen: true,
      }),
      true,
    )
  })

  it('una advertencia crítica nueva fuerza la apertura', () => {
    writeSectionPreference('group', 7, 'members', false, 'members:ok:fresh')

    assert.equal(
      resolveSectionOpen({
        stored: readSectionPreference('group', 7, 'members'),
        context: 'standings:tiebreak:fresh',
        defaultOpen: true,
        forceOpen: true,
      }),
      true,
    )
  })

  it('respeta el plegado manual después de consultar la advertencia', () => {
    writeSectionPreference('group', 7, 'members', false, 'standings:tiebreak:fresh')

    assert.equal(
      resolveSectionOpen({
        stored: readSectionPreference('group', 7, 'members'),
        context: 'standings:tiebreak:fresh',
        defaultOpen: true,
        forceOpen: true,
      }),
      false,
    )
  })

  it('descarta valores inexistentes o inválidos', () => {
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)

    globalThis.sessionStorage.setItem(sectionStorageKey('competition', 1, 'checkIn'), '{')
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)

    globalThis.sessionStorage.setItem(
      sectionStorageKey('competition', 1, 'checkIn'),
      JSON.stringify({ open: 'si', context: 'no_groups' }),
    )
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)

    globalThis.sessionStorage.setItem(
      sectionStorageKey('competition', 1, 'checkIn'),
      JSON.stringify({ open: true, context: 12 }),
    )
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)
  })

  it('tolera sessionStorage ausente o inaccesible', () => {
    delete globalThis.sessionStorage
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)
    writeSectionPreference('competition', 1, 'checkIn', true, 'no_groups')

    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() {
        throw new Error('denied')
      },
    })
    assert.equal(readSectionPreference('competition', 1, 'checkIn'), null)
    writeSectionPreference('competition', 1, 'checkIn', false, 'no_groups')
  })

  it('la preferencia sobrevive a una lectura posterior equivalente a recargar', () => {
    writeSectionPreference('tournament', 3, 'tables', true, 'in_progress:has')

    assert.equal(
      resolveSectionOpen({
        stored: readSectionPreference('tournament', 3, 'tables'),
        context: 'in_progress:has',
        defaultOpen: false,
      }),
      true,
    )
  })
})
