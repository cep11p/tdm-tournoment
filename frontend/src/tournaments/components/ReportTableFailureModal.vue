<script setup>
import { ExclamationTriangleIcon } from '@heroicons/vue/24/outline'
import { computed, ref, watch } from 'vue'

import BaseModal from '../../shared/components/BaseModal.vue'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import TableAllocationService from '../services/TableAllocationService'
import { describeFailureResult, listFreeTables, reconcileFailureTarget } from '../utils/tableAllocation'

/**
 * Falla de mesa: la mesa queda fuera de servicio. Si un grupo la usaba, el
 * organizador elige trasladarlo a una mesa libre o devolverlo a la espera
 * (conserva su turno).
 */
const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  tournamentId: {
    type: [String, Number],
    required: true,
  },
  // Tarjeta de mesa (buildTableCards).
  table: {
    type: Object,
    default: null,
  },
  // Mesas de la vista general, para ofrecer destinos libres.
  tables: {
    type: Array,
    default: () => [],
  },
})

// saved: { overview, message } con la vista general devuelta por el backend.
// refreshed: vista general releída tras un rechazo (el modal sigue abierto).
const emit = defineEmits(['close', 'saved', 'refreshed'])

const MODE_MOVE = 'move'
const MODE_QUEUE = 'queue'

const mode = ref(MODE_QUEUE)
const targetTableId = ref(null)
const reason = ref('')
const isSubmitting = ref(false)
const isRefreshingTables = ref(false)
const submitError = ref('')

const affectedGroup = computed(() => props.table?.group ?? null)
const freeTables = computed(() => listFreeTables(props.tables, { excludeTableId: props.table?.id }))
const targetTable = computed(
  () => freeTables.value.find((table) => table.id === targetTableId.value) ?? null,
)

const canSubmit = computed(() => {
  if (isSubmitting.value || isRefreshingTables.value || !props.table) {
    return false
  }

  return !affectedGroup.value || mode.value === MODE_QUEUE || Boolean(targetTable.value)
})

const handleClose = () => {
  if (!isSubmitting.value) {
    emit('close')
  }
}

const handleSubmit = async () => {
  if (!canSubmit.value) {
    return
  }

  const moving = Boolean(affectedGroup.value) && mode.value === MODE_MOVE
  const message = describeFailureResult({
    tableName: props.table.displayName,
    groupName: affectedGroup.value?.name ?? null,
    targetName: moving ? targetTable.value.displayName : null,
  })

  isSubmitting.value = true
  submitError.value = ''

  try {
    const overview = await TableAllocationService.reportFailure(props.tournamentId, props.table.id, {
      targetPlayingTableId: moving ? targetTableId.value : null,
      reason: reason.value.trim() || null,
    })
    emit('saved', { overview, message })
  } catch (error) {
    submitError.value = extractApiErrorMessage(error, 'No se pudo reportar la falla de la mesa.')
    isSubmitting.value = false
    await refreshTables()
  } finally {
    isSubmitting.value = false
  }
}

// Ante un rechazo (por ejemplo, el destino ya no está libre) se releen las
// mesas para poder elegir otro destino sin cerrar el modal.
const refreshTables = async () => {
  isRefreshingTables.value = true

  try {
    const overview = await TableAllocationService.show(props.tournamentId)
    emit('refreshed', overview)
  } catch {
    // Se conserva la lista anterior; el error del envío ya está a la vista.
  } finally {
    isRefreshingTables.value = false
  }
}

// Cuando llegan mesas nuevas, el destino elegido se valida contra ellas.
watch(freeTables, (tables) => {
  const next = reconcileFailureTarget({
    freeTables: tables,
    targetTableId: targetTableId.value,
    mode: mode.value,
  })
  targetTableId.value = next.targetTableId
  mode.value = next.mode
})

watch(
  () => props.show,
  (isVisible) => {
    if (!isVisible) {
      return
    }

    mode.value = MODE_QUEUE
    targetTableId.value = null
    reason.value = ''
    submitError.value = ''
  },
)

watch(targetTableId, (value) => {
  if (value !== null) {
    mode.value = MODE_MOVE
  }
})
</script>

<template>
  <BaseModal
    :show="show"
    :title="`Reportar falla de ${table?.displayName ?? 'la mesa'}`"
    size="md"
    :prevent-close="isSubmitting"
    @close="handleClose"
  >
    <div class="space-y-4">
      <div
        class="flex gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-red-900 dark:border-red-900 dark:bg-red-950/30 dark:text-red-100"
      >
        <ExclamationTriangleIcon class="h-5 w-5 shrink-0" aria-hidden="true" />
        <p>
          La mesa quedará <strong>fuera de servicio</strong> y no recibirá grupos. Cuando esté reparada,
          podés volver a activarla desde el catálogo de mesas del torneo.
        </p>
      </div>

      <fieldset v-if="affectedGroup" class="space-y-2">
        <legend class="font-medium text-slate-900 dark:text-slate-100">
          ¿Qué hacemos con {{ affectedGroup.name }}
          <span class="font-normal text-slate-500 dark:text-slate-400">({{ affectedGroup.competitionName }})</span>?
        </legend>

        <label
          class="flex cursor-pointer gap-3 rounded-md border px-3 py-2"
          :class="mode === 'queue' ? 'border-emerald-400 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/30' : 'border-slate-200 dark:border-slate-700'"
        >
          <input
            v-model="mode"
            type="radio"
            name="failure-mode"
            value="queue"
            class="mt-0.5 h-4 w-4 text-emerald-700 focus:ring-emerald-600 dark:bg-slate-800"
          >
          <span>
            <span class="block font-medium text-slate-900 dark:text-slate-100">Devolverlo a la espera</span>
            <span class="block text-xs text-slate-500 dark:text-slate-400">
              Conserva su turno y recibe la próxima mesa que se libere.
            </span>
          </span>
        </label>

        <label
          class="flex gap-3 rounded-md border px-3 py-2"
          :class="[
            freeTables.length === 0 ? 'cursor-not-allowed opacity-70' : 'cursor-pointer',
            mode === 'move' ? 'border-emerald-400 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/30' : 'border-slate-200 dark:border-slate-700',
          ]"
        >
          <input
            v-model="mode"
            type="radio"
            name="failure-mode"
            value="move"
            class="mt-0.5 h-4 w-4 text-emerald-700 focus:ring-emerald-600 dark:bg-slate-800"
            :disabled="freeTables.length === 0"
          >
          <span class="min-w-0 flex-1 space-y-2">
            <span class="block font-medium text-slate-900 dark:text-slate-100">Trasladarlo a otra mesa</span>
            <span v-if="freeTables.length === 0" class="block text-xs text-slate-500 dark:text-slate-400">
              No hay mesas libres en este momento.
            </span>
            <select
              v-else
              v-model="targetTableId"
              aria-label="Mesa de destino"
              class="block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
            >
              <option :value="null" disabled>Elegí una mesa libre</option>
              <option v-for="free in freeTables" :key="free.id" :value="free.id">
                {{ free.displayName }}
              </option>
            </select>
          </span>
        </label>
      </fieldset>

      <p v-else class="text-slate-600 dark:text-slate-300">Ningún grupo está usando esta mesa.</p>

      <div>
        <label for="failure-reason" class="block font-medium text-slate-700 dark:text-slate-200">
          Motivo <span class="font-normal text-slate-500 dark:text-slate-400">(opcional)</span>
        </label>
        <textarea
          id="failure-reason"
          v-model="reason"
          rows="2"
          maxlength="500"
          placeholder="Ej.: red rota, mesa inestable"
          class="mt-1 block w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
        />
      </div>

      <p v-if="submitError" class="text-red-600 dark:text-red-400" role="alert">
        {{ submitError }}
        <span v-if="isRefreshingTables" class="text-slate-500 dark:text-slate-400">Actualizando mesas...</span>
        <span v-else-if="affectedGroup" class="text-slate-600 dark:text-slate-300">
          Revisá las mesas libres y elegí otro destino.
        </span>
      </p>
    </div>

    <template #footer>
      <button
        type="button"
        class="rounded-md border border-slate-300 px-3 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-70 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
        :disabled="isSubmitting"
        @click="handleClose"
      >
        Cancelar
      </button>
      <button
        type="button"
        class="rounded-md bg-red-700 px-3 py-2 font-medium text-white hover:bg-red-600 disabled:cursor-not-allowed disabled:opacity-70 dark:bg-red-600 dark:hover:bg-red-500"
        :disabled="!canSubmit"
        @click="handleSubmit"
      >
        {{ isSubmitting ? 'Reportando...' : 'Confirmar falla' }}
      </button>
    </template>
  </BaseModal>
</template>
