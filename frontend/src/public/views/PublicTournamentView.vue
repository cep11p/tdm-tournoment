<script setup>
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'

import PublicTournamentService from '../services/PublicTournamentService'
import { publicTournamentLoadError } from '../utils/publicTournamentLoad'
import { getTournamentStatusLabel } from '../../tournaments/utils/tournamentListDisplay'

const UNAVAILABLE = 'Este torneo no está disponible para consulta pública.'

const route = useRoute()
const tournament = ref(null)
const isLoading = ref(false)
const errorKind = ref('')

const publicId = computed(() => String(route.params.publicId ?? ''))

const formatDate = (value) => {
  if (!value) {
    return '—'
  }

  const [year, month, day] = String(value).split('-')

  if (!year || !month || !day) {
    return value
  }

  return `${day}/${month}/${year}`
}

const load = async () => {
  tournament.value = null
  errorKind.value = ''
  isLoading.value = true

  try {
    tournament.value = await PublicTournamentService.show(publicId.value)
  } catch (error) {
    tournament.value = null
    errorKind.value = publicTournamentLoadError(error)
  } finally {
    isLoading.value = false
  }
}

watch(publicId, load, { immediate: true })
</script>

<template>
  <section class="space-y-4">
    <p v-if="isLoading" class="text-sm text-slate-600 dark:text-slate-400">Cargando torneo...</p>

    <div
      v-else-if="errorKind === 'unavailable'"
      class="rounded-md border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
    >
      <h1 class="text-lg font-semibold text-slate-900 dark:text-slate-100">Consulta pública</h1>
      <p class="mt-2 text-sm text-slate-600 dark:text-slate-400">{{ UNAVAILABLE }}</p>
    </div>

    <div
      v-else-if="errorKind === 'network'"
      class="rounded-md border border-red-200 bg-white p-4 dark:border-red-900 dark:bg-slate-900"
    >
      <h1 class="text-lg font-semibold text-slate-900 dark:text-slate-100">No se pudo consultar el torneo</h1>
      <p class="mt-2 text-sm text-slate-600 dark:text-slate-400">
        Revisá la conexión e intentá de nuevo.
      </p>
      <button
        type="button"
        class="mt-3 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300"
        @click="load"
      >
        Reintentar
      </button>
    </div>

    <article
      v-else-if="tournament"
      class="rounded-md border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"
    >
      <p class="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">
        Consulta pública
      </p>
      <h1 class="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">{{ tournament.name }}</h1>
      <dl class="mt-4 space-y-2 text-sm">
        <div class="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt class="w-28 shrink-0 text-slate-500 dark:text-slate-400">Lugar</dt>
          <dd class="text-slate-900 dark:text-slate-100">{{ tournament.location }}</dd>
        </div>
        <div class="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt class="w-28 shrink-0 text-slate-500 dark:text-slate-400">Inicio</dt>
          <dd class="text-slate-900 dark:text-slate-100">{{ formatDate(tournament.start_date) }}</dd>
        </div>
        <div class="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt class="w-28 shrink-0 text-slate-500 dark:text-slate-400">Fin</dt>
          <dd class="text-slate-900 dark:text-slate-100">{{ formatDate(tournament.end_date) }}</dd>
        </div>
        <div class="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
          <dt class="w-28 shrink-0 text-slate-500 dark:text-slate-400">Estado</dt>
          <dd class="text-slate-900 dark:text-slate-100">{{ getTournamentStatusLabel(tournament.status) }}</dd>
        </div>
      </dl>
      <p class="mt-4 text-sm text-slate-600 dark:text-slate-400">
        Por ahora solo está disponible la información general.
      </p>
    </article>
  </section>
</template>
