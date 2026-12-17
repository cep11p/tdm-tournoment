<script setup>
import { computed } from 'vue'

import { presentPublicGroupGames } from '../utils/publicGroupGames.js'

const props = defineProps({
  group: {
    type: Object,
    required: true,
  },
})

const view = computed(() => presentPublicGroupGames(props.group))

const statusClass = (code) => {
  if (code === 'in_progress') {
    return 'bg-sky-100 text-sky-800 dark:bg-sky-900/60 dark:text-sky-200'
  }

  if (code === 'finished') {
    return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200'
  }

  return 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
}

const badgeClass = (code) => {
  if (code === 'withdrawn') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
  }

  return 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200'
}

const scoreGridClass = (game) => {
  const hasWinner = game.sides.some((side) => side.won)

  if (hasWinner && game.showScore) {
    return 'grid-cols-[minmax(0,1fr)_2.75rem_2.25rem]'
  }

  if (hasWinner) {
    return 'grid-cols-[minmax(0,1fr)_2.75rem]'
  }

  if (game.showScore) {
    return 'grid-cols-[minmax(0,1fr)_2.25rem]'
  }

  return 'grid-cols-1'
}
</script>

<template>
  <section
    aria-labelledby="public-games-heading"
    class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
  >
    <h3 id="public-games-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
      Partidos
    </h3>
    <p v-if="view.sharedRules" class="mt-1 break-words text-sm text-slate-600 dark:text-slate-400">
      {{ view.sharedRules }}
    </p>
    <p v-if="view.isEmpty" class="mt-2 text-sm leading-5 text-slate-600 dark:text-slate-400">
      Todavía no hay partidos para consultar.
    </p>
    <div v-else class="mt-3 space-y-4">
      <section v-for="round in view.rounds" :key="round.key" class="min-w-0" :aria-label="round.label">
        <h4 class="text-sm font-semibold text-slate-800 dark:text-slate-100">
          {{ round.label }}
        </h4>
        <ul class="mt-2 space-y-2">
          <li
            v-for="game in round.games"
            :key="game.id"
            class="min-w-0 rounded-md border border-slate-200 p-2.5 dark:border-slate-700"
          >
            <div class="flex items-baseline justify-between gap-2">
              <p v-if="game.matchLabel" class="min-w-0 text-sm font-medium text-slate-700 dark:text-slate-200">
                {{ game.matchLabel }}
              </p>
              <span
                v-if="game.statusLabel"
                class="ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold"
                :class="statusClass(game.statusCode)"
              >
                {{ game.statusLabel }}
              </span>
            </div>
            <div class="mt-1.5 space-y-1">
              <div
                v-for="(side, index) in game.sides"
                :key="`${game.id}-${index}`"
                class="grid items-baseline gap-x-2"
                :class="scoreGridClass(game)"
              >
                <p class="min-w-0 break-words text-sm leading-5 text-slate-800 dark:text-slate-200">
                  <span :class="side.won ? 'font-semibold text-slate-950 dark:text-white' : ''">{{ side.name }}</span>
                  <span
                    v-if="side.badge"
                    class="ml-1.5 inline-flex rounded-full px-2 py-0.5 align-baseline text-xs font-semibold"
                    :class="badgeClass(side.badge.code)"
                  >
                    {{ side.badge.label }}
                  </span>
                </p>
                <span
                  v-if="game.sides.some((item) => item.won)"
                  class="w-10 shrink-0 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
                >
                  {{ side.won ? 'Ganó' : '' }}
                </span>
                <span
                  v-if="game.showScore"
                  class="text-right text-lg font-bold leading-5 tabular-nums text-slate-950 dark:text-white"
                >
                  {{ side.setsLabel }}
                </span>
              </div>
            </div>
            <p
              v-if="game.points.length > 0"
              class="mt-1.5 flex flex-wrap gap-x-1.5 gap-y-0.5 text-sm leading-5 text-slate-700 dark:text-slate-200"
            >
              <span>Sets:</span>
              <template v-for="(score, index) in game.points" :key="`${game.id}-set-${index}`">
                <span class="tabular-nums">{{ score }}</span>
                <span v-if="index < game.points.length - 1" aria-hidden="true">·</span>
              </template>
            </p>
            <p v-if="game.emptySetsLabel" class="mt-1.5 text-xs leading-4 text-slate-600 dark:text-slate-400">
              {{ game.emptySetsLabel }}
            </p>
            <p v-if="game.rulesLabel" class="mt-1 break-words text-xs leading-4 text-slate-500 dark:text-slate-400">
              {{ game.rulesLabel }}
            </p>
          </li>
        </ul>
      </section>
    </div>
  </section>
</template>
