<script setup>
import { computed } from 'vue'

import { presentPublicGroupStandings } from '../utils/publicGroupStandings.js'
import { publicEmptyMessage } from '../utils/publicCompetitionSummary'

const props = defineProps({
  group: {
    type: Object,
    required: true,
  },
  notPlayed: {
    type: Boolean,
    default: false,
  },
})

const view = computed(() => presentPublicGroupStandings(props.group))

const toneClass = (tone) => {
  if (tone === 'qualified') {
    return 'border-emerald-500 bg-emerald-50/70 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
  }

  if (tone === 'qualifying_zone') {
    return 'border-sky-500 bg-sky-50/80 text-sky-800 dark:bg-sky-950/40 dark:text-sky-200'
  }

  if (tone === 'pending_tiebreak' || tone === 'withdrawn') {
    return 'border-amber-500 bg-amber-50/80 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
  }

  if (tone === 'disqualified') {
    return 'border-red-500 bg-red-50/80 text-red-800 dark:bg-red-950/40 dark:text-red-200'
  }

  return 'border-slate-300 bg-slate-50 text-slate-600 dark:border-slate-600 dark:bg-slate-800/60 dark:text-slate-300'
}
</script>

<template>
  <section
    v-if="view.visible"
    aria-labelledby="public-standings-heading"
    class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
  >
    <h3 id="public-standings-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
      Posiciones
    </h3>
    <p
      v-for="notice in view.notices"
      :key="notice"
      class="mt-1 break-words text-sm font-medium text-slate-700 dark:text-slate-200"
    >
      {{ notice }}
    </p>
    <p v-if="view.isEmpty" class="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-400">
      {{ publicEmptyMessage('standings', notPlayed) }}
    </p>
    <table v-else aria-labelledby="public-standings-heading" class="mt-2 w-full table-fixed text-sm">
      <thead>
        <tr class="text-left text-xs text-slate-500 dark:text-slate-400">
          <th scope="col" class="w-8 py-1 pr-1 font-medium" aria-label="Posición">Pos</th>
          <th scope="col" class="py-1 pr-2 font-medium">Participante</th>
          <th scope="col" class="w-8 py-1 text-center font-medium tabular-nums" aria-label="Partidos jugados">PJ</th>
          <th scope="col" class="w-8 py-1 text-center font-medium tabular-nums" aria-label="Partidos ganados">PG</th>
          <th scope="col" class="w-8 py-1 text-center font-medium tabular-nums" aria-label="Partidos perdidos">PP</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in view.rows" :key="row.key" class="border-t border-slate-100 align-top dark:border-slate-800">
          <th scope="row" class="py-2 pr-1 text-left font-semibold tabular-nums text-slate-900 dark:text-slate-100">
            {{ row.position }}
          </th>
          <td class="min-w-0 py-2 pr-2">
            <span class="block break-words font-medium text-slate-900 dark:text-slate-100">{{ row.name }}</span>
            <span
              v-if="row.qualification"
              class="mt-1 inline-block max-w-full break-words border-l-2 px-1.5 py-0.5 text-xs font-semibold leading-4"
              :class="toneClass(row.tone)"
            >
              {{ row.qualification }}
            </span>
          </td>
          <td class="py-2 text-center tabular-nums text-slate-700 dark:text-slate-200">{{ row.played }}</td>
          <td class="py-2 text-center tabular-nums text-slate-700 dark:text-slate-200">{{ row.won }}</td>
          <td class="py-2 text-center tabular-nums text-slate-700 dark:text-slate-200">{{ row.lost }}</td>
        </tr>
      </tbody>
    </table>
  </section>
</template>
