<script setup>
import { computed, ref, watch } from 'vue'

import BaseModal from '../../shared/components/BaseModal.vue'
import { extractApiErrorMessage } from '../../shared/utils/extractApiErrorMessage'
import TableAllocationService from '../../tournaments/services/TableAllocationService'
import { listFreeTables } from '../../tournaments/utils/tableAllocation'
import GroupService from '../services/GroupService'

/**
 * Traslado de un grupo que está jugando a otra mesa libre del torneo. Las
 * mesas libres se leen al abrir para no ofrecer datos viejos.
 */
const props = defineProps({
  show: {
    type: Boolean,
    default: false,
  },
  tournamentId: {
    type: [String, Number],
    default: null,
  },
  groupId: {
    type: [String, Number],
    default: null,
  },
  groupName: {
    type: String,
    default: 'Grupo',
  },
  currentTableId: {
    type: [String, Number],
    default: null,
  },
  currentTableName: {
    type: String,
    default: '',
  },
})

// saved: { status, message } con el estado del grupo devuelto por el backend.
const emit = defineEmits(['close', 'saved'])

const isLoading = ref(false)
const isSubmitting = ref(false)
const loadError = ref('')
const submitError = ref('')
const freeTables = ref([])
const selectedTableId = ref(null)

const isBusy = computed(() => isLoading.value || isSubmitting.value)
const selectedTable = computed(
  () => freeTables.value.find((table) => table.id === selectedTableId.value) ?? null,
)
const canSubmit = computed(() => !isBusy.value && Boolean(selectedTable.value))

const loadFreeTables = async () => {
  if (!props.tournamentId) {
    loadError.value = 'No se pudo identificar el torneo del grupo.'
    return
  }

  isLoading.value = true
  loadError.value = ''

  try {
    const overview = await TableAllocationService.show(props.tournamentId)
    freeTables.value = listFreeTables(overview?.tables, { excludeTableId: props.currentTableId })

    if (!freeTables.value.some((table) => table.id === selectedTableId.value)) {
      selectedTableId.value = null
    }
  } catch (error) {
    loadError.value = extractApiErrorMessage(error, 'No se pudieron cargar las mesas libres.')
  } finally {
    isLoading.value = false
  }
}

const handleClose = () => {
  if (!isSubmitting.value) {
    emit('close')
  }
}

const handleSubmit = async () => {
  if (!canSubmit.value) {
    return
  }

  const targetName = selectedTable.value.displayName
  isSubmitting.value = true
  submitError.value = ''

  try {
    const status = await GroupService.movePlayingTable(props.groupId, selectedTableId.value)
    emit('saved', { status, message: `${props.groupName} pasó a ${targetName}.` })
  } catch (error) {
    submitError.value = extractApiErrorMessage(error, 'No se pudo trasladar el grupo.')
    await loadFreeTables()
  } finally {
    isSubmitting.value = false
  }
}

watch(
  () => props.show,
  (isVisible) => {
    if (!isVisible) {
      return
    }

    submitError.value = ''
    selectedTableId.value = null
    freeTables.value = []
    loadFreeTables()
  },
)
</script>

<template>
  <BaseModal
    :show="show"
    :title="`Trasladar ${groupName}`"
    :description="currentTableName ? `Ahora juega en ${currentTableName}. Elegí una mesa libre.` : 'Elegí una mesa libre.'"
    size="md"
    :prevent-close="isSubmitting"
    @close="handleClose"
  >
    <div class="space-y-3">
      <p v-if="isLoading" class="text-slate-600 dark:text-slate-300" role="status">Cargando mesas libres...</p>
      <p v-else-if="loadError" class="text-red-600 dark:text-red-400" role="alert">{{ loadError }}</p>

      <template v-else>
        <p
          v-if="freeTables.length === 0"
          class="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-100"
        >
          No hay mesas libres en este momento. El traslado nunca desplaza a otro grupo.
        </p>

        <fieldset v-else class="space-y-1.5">
          <legend class="sr-only">Mesas libres</legend>

          <label
            v-for="table in freeTables"
            :key="table.id"
            class="flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800/60"
            :class="
              selectedTableId === table.id
                ? 'border-emerald-400 bg-emerald-50/60 dark:border-emerald-700 dark:bg-emerald-950/30'
                : 'border-slate-200 dark:border-slate-700'
            "
          >
            <input
              v-model="selectedTableId"
              type="radio"
              name="move-target-table"
              class="h-4 w-4 text-emerald-700 focus:ring-emerald-600 dark:bg-slate-800"
              :value="table.id"
            >
            <span class="font-medium text-slate-900 dark:text-slate-100">{{ table.displayName }}</span>
          </label>
        </fieldset>
      </template>

      <p class="text-xs text-slate-500 dark:text-slate-400">
        La mesa que deja queda disponible para el siguiente grupo en espera.
      </p>

      <p v-if="submitError" class="text-red-600 dark:text-red-400" role="alert">{{ submitError }}</p>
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
        class="rounded-md bg-emerald-700 px-3 py-2 font-medium text-white hover:bg-emerald-600 disabled:cursor-not-allowed disabled:opacity-70 dark:bg-emerald-600 dark:hover:bg-emerald-500"
        :disabled="!canSubmit"
        @click="handleSubmit"
      >
        {{ isSubmitting ? 'Trasladando...' : 'Trasladar' }}
      </button>
    </template>
  </BaseModal>
</template>
