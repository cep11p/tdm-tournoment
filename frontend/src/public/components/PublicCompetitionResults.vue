<script setup>
import { computed } from 'vue'
import { InformationCircleIcon } from '@heroicons/vue/24/outline'

import { presentPublicResults } from '../utils/publicResults.js'
import PublicCompetitionFinalStandings from './PublicCompetitionFinalStandings.vue'
import PublicCompetitionPodium from './PublicCompetitionPodium.vue'
import PublicErrorNotice from './PublicErrorNotice.vue'

const props = defineProps({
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

const view = computed(() => (props.results ? presentPublicResults(props.results) : null))
const failure = computed(() => props.errorKind || (props.results && !view.value ? 'malformed' : ''))
</script>

<template>
  <div
    v-if="!failure && (isLoading || results == null)"
    class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
    role="status"
    aria-busy="true"
  >
    <p class="text-sm text-slate-600 dark:text-slate-400">Cargando resultados...</p>
    <div class="mt-3 h-5 w-40 rounded bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-24 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-16 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
  </div>

  <PublicErrorNotice v-else-if="failure" :kind="failure" subject="results" @retry="emit('retry')" />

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
      <h2 id="public-results-heading" class="text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100">
        Resultados finales
      </h2>
    </header>
    <PublicCompetitionPodium :podium="view.podium" />
    <PublicCompetitionFinalStandings :standings="view.standings" />
  </section>
</template>
