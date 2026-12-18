<script setup>
import { computed } from 'vue'

import { presentPublicGroupGames } from '../utils/publicGroupGames.js'
import { publicEmptyMessage } from '../utils/publicCompetitionSummary'
import PublicGameCard from './PublicGameCard.vue'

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

const view = computed(() => presentPublicGroupGames(props.group))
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
      {{ publicEmptyMessage('games', notPlayed) }}
    </p>
    <div v-else class="mt-3 space-y-4">
      <section v-for="round in view.rounds" :key="round.key" class="min-w-0" :aria-label="round.label">
        <h4 class="text-sm font-semibold text-slate-800 dark:text-slate-100">
          {{ round.label }}
        </h4>
        <ul class="mt-2 space-y-2">
          <PublicGameCard v-for="game in round.games" :key="game.id" :game="game" />
        </ul>
      </section>
    </div>
  </section>
</template>
