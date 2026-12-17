<script setup>
const props = defineProps({
  game: {
    type: Object,
    required: true,
  },
})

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

const hasWinner = () => props.game.sides?.some((side) => side.won) === true

const scoreGridClass = () => {
  const winner = hasWinner()
  const score = props.game.showScore === true

  if (winner && score) {
    return 'grid-cols-[minmax(0,1fr)_2.75rem_2.25rem]'
  }

  if (winner) {
    return 'grid-cols-[minmax(0,1fr)_2.75rem]'
  }

  if (score) {
    return 'grid-cols-[minmax(0,1fr)_2.25rem]'
  }

  return 'grid-cols-1'
}
</script>

<template>
  <li
    class="min-w-0 rounded-md border p-2.5"
    :class="game.tone === 'dashed'
      ? 'border-dashed border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-950'
      : 'border-slate-200 dark:border-slate-700'"
  >
    <div class="flex items-baseline justify-between gap-2">
      <p v-if="game.matchLabel" class="min-w-0 text-sm font-medium text-slate-700 dark:text-slate-200">
        {{ game.matchLabel }}
      </p>
      <span
        v-if="game.marker"
        class="ml-auto shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300"
      >
        {{ game.marker }}
      </span>
      <span
        v-else-if="game.statusLabel"
        class="ml-auto shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold"
        :class="statusClass(game.statusCode)"
      >
        {{ game.statusLabel }}
      </span>
    </div>
    <div class="mt-1.5 space-y-1">
      <div
        v-for="(side, index) in game.sides"
        :key="index"
        class="grid items-baseline gap-x-2"
        :class="scoreGridClass()"
      >
        <p class="min-w-0 break-words text-sm leading-5 text-slate-800 dark:text-slate-200">
          <span
            :class="[
              side.won ? 'font-semibold text-slate-950 dark:text-white' : '',
              side.bye ? 'font-medium italic text-slate-700 dark:text-slate-200' : '',
            ]"
          >
            {{ side.name }}
          </span>
          <span
            v-if="side.badge"
            class="ml-1.5 inline-flex rounded-full px-2 py-0.5 align-baseline text-xs font-semibold not-italic"
            :class="badgeClass(side.badge.code)"
          >
            {{ side.badge.label }}
          </span>
          <span
            v-if="side.origin"
            class="mt-0.5 block text-xs leading-4 font-normal text-slate-600 not-italic dark:text-slate-300"
          >
            {{ side.origin }}
          </span>
          <span
            v-if="side.reference"
            class="mt-0.5 block text-xs leading-4 font-normal text-slate-600 not-italic dark:text-slate-300"
          >
            {{ side.reference }}
          </span>
        </p>
        <span
          v-if="hasWinner()"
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
    <div v-if="game.points?.length > 0" class="mt-1.5">
      <p class="text-xs leading-4 text-slate-600 dark:text-slate-300">Sets</p>
      <p class="mt-0.5 flex flex-wrap gap-x-2.5 gap-y-0.5 text-sm leading-5 text-slate-800 dark:text-slate-100">
        <span
          v-for="(score, index) in game.points"
          :key="index"
          class="whitespace-nowrap tabular-nums"
        >
          {{ score }}
        </span>
      </p>
    </div>
    <p v-if="game.emptySetsLabel" class="mt-1.5 text-xs leading-4 text-slate-600 dark:text-slate-400">
      {{ game.emptySetsLabel }}
    </p>
    <p v-if="game.note" class="mt-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
      {{ game.note }}
    </p>
    <p v-if="game.rulesLabel" class="mt-1 break-words text-xs leading-4 text-slate-500 dark:text-slate-400">
      {{ game.rulesLabel }}
    </p>
  </li>
</template>
