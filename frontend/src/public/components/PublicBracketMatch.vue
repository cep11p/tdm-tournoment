<script setup>
defineProps({
  game: {
    type: Object,
    required: true,
  },
  flow: {
    type: Boolean,
    default: false,
  },
})

const statusClass = (code) => {
  if (code === 'in_progress') {
    return 'text-sky-800 dark:text-sky-200'
  }

  if (code === 'finished') {
    return 'text-emerald-800 dark:text-emerald-200'
  }

  return 'text-slate-600 dark:text-slate-300'
}
</script>

<template>
  <button
    type="button"
    class="block min-w-0 overflow-hidden rounded-md border px-1.5 py-1 text-left hover:border-sky-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:hover:border-sky-300 dark:focus-visible:ring-sky-300"
    :class="[
      flow
        ? 'relative w-full'
        : 'absolute inset-x-0 top-1/2 z-10 max-h-[calc(var(--bracket-cell)-0.75rem)] -translate-y-1/2',
      game.tone === 'dashed'
        ? 'border-dashed border-slate-400 bg-slate-50 dark:border-slate-500 dark:bg-slate-950'
        : 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900',
    ]"
    :data-slot="game.key"
  >
    <span class="flex items-baseline justify-between gap-1">
      <span v-if="game.matchLabel" class="min-w-0 truncate text-[11px] font-medium leading-4 text-slate-700 dark:text-slate-200">
        {{ game.matchLabel }}
      </span>
      <span
        v-if="game.bye"
        class="ml-auto shrink-0 rounded bg-sky-100 px-1 text-[10px] font-semibold uppercase leading-4 tracking-wide text-sky-900 dark:bg-sky-900/60 dark:text-sky-100"
      >
        {{ game.marker }}
      </span>
      <span
        v-else-if="game.marker"
        class="ml-auto shrink-0 text-[10px] font-semibold uppercase leading-4 tracking-wide text-slate-600 dark:text-slate-300"
      >
        {{ game.marker }}
      </span>
      <span
        v-else-if="game.statusLabel"
        class="ml-auto shrink-0 text-[10px] font-semibold leading-4"
        :class="statusClass(game.statusCode)"
      >
        {{ game.statusLabel }}
      </span>
    </span>
    <span
      v-for="(side, index) in game.sides"
      :key="index"
      class="mt-0.5 grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1"
    >
      <span class="min-w-0">
        <span
          class="line-clamp-2 text-xs leading-4"
          :class="side.won
            ? 'font-semibold text-slate-950 dark:text-white'
            : 'text-slate-800 dark:text-slate-100'"
          :title="side.fullName"
        >
          <template v-if="side.fullName !== side.name">
            <span aria-hidden="true">{{ side.name }}</span>
            <span class="sr-only">{{ side.fullName }}</span>
          </template>
          <template v-else>{{ side.name }}</template>
          <span v-if="side.won" class="sr-only"> (ganador)</span>
        </span>
        <span
          v-if="side.origin"
          class="block truncate text-[11px] font-normal leading-4 text-slate-600 dark:text-slate-300"
          :title="side.origin"
        >
          {{ side.origin }}
        </span>
      </span>
      <span
        v-if="game.showScore"
        class="min-w-5 rounded px-1 text-center text-sm leading-4 font-bold tabular-nums"
        :class="side.won
          ? 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/70 dark:text-emerald-50'
          : 'text-slate-700 dark:text-slate-200'"
      >
        {{ side.setsLabel }}
      </span>
    </span>
    <span v-if="game.note" class="mt-0.5 block truncate text-[11px] leading-4 text-slate-600 dark:text-slate-300">
      {{ game.note }}
    </span>
    <span class="sr-only">. Ver partido en Por rondas</span>
  </button>
</template>
