<script setup>
import { computed } from 'vue'
import { ExclamationTriangleIcon, InformationCircleIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'

import { presentPublicResults } from '../utils/publicResults.js'
import PublicCompetitionFinalStandings from './PublicCompetitionFinalStandings.vue'
import PublicCompetitionPodium from './PublicCompetitionPodium.vue'

const SERVER_MESSAGE = 'No se pudieron consultar los resultados de esta competencia.'

const props = defineProps({
  competitionType: {
    type: String,
    default: '',
  },
  results: {
    default: null,
    validator: (value) => value == null || typeof value === 'object',
  },
  isLoading: {
    type: Boolean,
    default: false,
  },
  errorKind: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['retry'])

const view = computed(() => (props.results ? presentPublicResults(props.results, props.competitionType) : null))
const isRateLimit = computed(() => props.errorKind === 'rate_limit')
const isServer = computed(() => props.errorKind === 'server' || props.errorKind === 'malformed' || (props.results && !view.value))
const isNetwork = computed(() => props.errorKind === 'network')
</script>

<template>
  <div
    v-if="!isRateLimit && !isServer && !isNetwork && (isLoading || results == null)"
    class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
    role="status"
    aria-busy="true"
  >
    <p class="text-sm text-slate-600 dark:text-slate-400">Cargando resultados...</p>
    <div class="mt-3 h-5 w-40 rounded bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-24 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-16 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
  </div>

  <div
    v-else-if="isRateLimit || isServer || isNetwork"
    class="rounded-lg border bg-white p-4 dark:bg-slate-900"
    :class="isRateLimit ? 'border-amber-200 dark:border-amber-900' : 'border-red-200 dark:border-red-900'"
    role="alert"
  >
    <ExclamationTriangleIcon
      v-if="isRateLimit"
      class="h-6 w-6 text-amber-600 dark:text-amber-300"
      aria-hidden="true"
    />
    <SignalSlashIcon v-else class="h-6 w-6 text-red-600 dark:text-red-300" aria-hidden="true" />
    <h2 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">
      {{ isRateLimit ? 'Demasiadas consultas' : (isServer ? 'No se pudieron consultar' : 'Sin conexión') }}
    </h2>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
      {{ isRateLimit ? 'Esperá un momento e intentá de nuevo.' : (isServer ? SERVER_MESSAGE : 'No hay conexión para consultar los resultados.') }}
    </p>
    <button
      type="button"
      class="mt-3 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:focus-visible:ring-sky-300"
      @click="emit('retry')"
    >
      Reintentar
    </button>
  </div>

  <div
    v-else-if="view && view.available === false"
    class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    role="status"
  >
    <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
    <h2 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">Resultados no disponibles</h2>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
      Los resultados oficiales no están disponibles en este momento.
    </p>
  </div>

  <section v-else-if="view" aria-labelledby="public-results-heading" class="min-w-0 space-y-4">
    <header class="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="public-results-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
        Resultados finales
      </h2>
      <p class="mt-1 text-sm text-slate-600 dark:text-slate-300">{{ view.headline }}</p>
    </header>
    <PublicCompetitionPodium :podium="view.podium" />
    <PublicCompetitionFinalStandings :standings="view.standings" />
  </section>
</template>
