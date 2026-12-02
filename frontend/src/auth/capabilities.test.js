import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  ALLOCATION_POLL_INTERVAL_MS,
  ASSIGNED_TABLE_DEACTIVATION_STANDBY_MESSAGE,
  GROUP_STATUS_POLL_INTERVAL_MS,
  assignedTableCatalogFeedback,
} from '../tournaments/utils/tableAllocation.js'
import {
  canUseTableAllocation,
  capabilitiesFromProfile,
  readTableAllocationCapability,
  shouldStartTableAllocationPolling,
  tableAllocationRouteAccess,
} from './capabilities.js'

const profile = (capabilities, permissions = ['groups.manage']) => ({
  id: 7,
  permissions,
  capabilities,
})

const assignedDeactivationError = {
  response: {
    status: 422,
    data: {
      errors: {
        playing_table: [
          'No se puede desactivar la mesa porque está asignada a un grupo. Usá “Reportar falla”.',
        ],
      },
    },
  },
}

const assignedDeletionError = {
  response: {
    status: 422,
    data: {
      errors: {
        playing_table: ['No se puede eliminar la mesa porque está asignada a un grupo.'],
      },
    },
  },
}

describe('capacidad de asignación de mesas', () => {
  it('con la capacidad habilitada conserva navegación, polling y el aviso del catálogo', () => {
    const capabilities = capabilitiesFromProfile(
      profile({ table_allocation_enabled: true }),
    )

    assert.equal(readTableAllocationCapability(capabilities), 'enabled')
    assert.equal(
      canUseTableAllocation({ capability: 'enabled', hasPermission: true }),
      true,
    )
    assert.equal(shouldStartTableAllocationPolling('enabled'), true)
    assert.equal(ALLOCATION_POLL_INTERVAL_MS, 25_000)
    assert.equal(GROUP_STATUS_POLL_INTERVAL_MS, 30_000)
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: true,
        capability: 'enabled',
      }),
      'allow',
    )

    const feedback = assignedTableCatalogFeedback(assignedDeactivationError, {
      deactivating: true,
      allocationEnabled: true,
    })

    assert.equal(feedback.showHint, true)
    assert.equal(feedback.message, null)
  })

  it('con la capacidad deshabilitada oculta la asignación y no consulta ni hace polling', () => {
    const capabilities = capabilitiesFromProfile(
      profile({ table_allocation_enabled: false }),
    )

    assert.equal(readTableAllocationCapability(capabilities), 'disabled')
    assert.equal(
      canUseTableAllocation({ capability: 'disabled', hasPermission: true }),
      false,
    )
    assert.equal(shouldStartTableAllocationPolling('disabled'), false)
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: true,
        capability: 'disabled',
      }),
      'redirect-tournament',
    )
  })

  it('no decide la ruta mientras el perfil se está cargando', () => {
    assert.equal(readTableAllocationCapability(null), 'unknown')
    assert.equal(capabilitiesFromProfile(null), null)
    assert.equal(shouldStartTableAllocationPolling('unknown'), false)
    assert.equal(
      canUseTableAllocation({ capability: 'unknown', hasPermission: true }),
      false,
    )
    assert.equal(
      tableAllocationRouteAccess({
        isLoadingProfile: true,
        hasProfile: false,
        hasPermission: true,
        capability: 'unknown',
      }),
      'wait',
    )
  })

  it('un perfil sin el campo no se trata como capacidad deshabilitada', () => {
    assert.equal(capabilitiesFromProfile(profile(undefined)), null)
    assert.equal(capabilitiesFromProfile(profile({})), null)
    assert.equal(readTableAllocationCapability(null), 'unknown')
    assert.notEqual(
      readTableAllocationCapability(null),
      readTableAllocationCapability({ table_allocation_enabled: false }),
    )
    assert.equal(shouldStartTableAllocationPolling('unknown'), false)
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: true,
        capability: 'unknown',
      }),
      'redirect-tournament',
    )
  })

  it('un error de perfil no redirige como si el módulo estuviera apagado', () => {
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: false,
        hasPermission: true,
        hasProfileError: true,
        capability: 'unknown',
      }),
      'defer',
    )
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: true,
        hasProfileError: true,
        capability: 'unknown',
      }),
      'defer',
    )
  })

  it('el cierre de sesión vuelve a dejar la capacidad desconocida', () => {
    const loaded = capabilitiesFromProfile(profile({ table_allocation_enabled: true }))

    assert.equal(readTableAllocationCapability(loaded), 'enabled')
    assert.equal(capabilitiesFromProfile(null), null)
    assert.equal(readTableAllocationCapability(null), 'unknown')
    assert.equal(shouldStartTableAllocationPolling('unknown'), false)
  })

  it('el catálogo sigue disponible y, sin asignación, no sugiere reportar una falla', () => {
    for (const capability of ['enabled', 'disabled', 'unknown']) {
      assert.equal(shouldStartTableAllocationPolling(capability) === true, capability === 'enabled')
    }

    const standby = assignedTableCatalogFeedback(assignedDeactivationError, {
      deactivating: true,
      allocationEnabled: false,
    })

    assert.equal(standby.showHint, false)
    assert.equal(
      standby.message,
      'No se puede desactivar la mesa porque conserva una asignación a un grupo.',
    )
    assert.equal(standby.message, ASSIGNED_TABLE_DEACTIVATION_STANDBY_MESSAGE)
    assert.doesNotMatch(
      standby.message,
      /Reportar falla|Mesas en juego|deje de ocuparla|TABLES-3|TABLE_ALLOCATION/,
    )

    const deletion = assignedTableCatalogFeedback(assignedDeletionError, {
      deactivating: false,
      allocationEnabled: false,
    })
    const deletionMessage = assignedDeletionError.response.data.errors.playing_table[0]

    assert.equal(deletion.showHint, false)
    assert.equal(deletion.message, null)
    assert.equal(deletionMessage, 'No se puede eliminar la mesa porque está asignada a un grupo.')
    assert.doesNotMatch(deletionMessage, /Reportar falla|Mesas en juego|podrá|deje de ocuparla/)
  })

  it('la capacidad no reemplaza al permiso', () => {
    assert.equal(
      canUseTableAllocation({ capability: 'enabled', hasPermission: false }),
      false,
    )
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: false,
        capability: 'enabled',
      }),
      'forbidden',
    )
    assert.equal(
      canUseTableAllocation({ capability: 'disabled', hasPermission: true }),
      false,
    )
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: false,
        capability: 'disabled',
      }),
      'forbidden',
    )
    assert.equal(
      tableAllocationRouteAccess({
        hasProfile: true,
        hasPermission: true,
        capability: 'disabled',
      }),
      'redirect-tournament',
    )
  })
})
