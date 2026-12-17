<script setup>
import { computed } from 'vue'
import { ExclamationTriangleIcon, InformationCircleIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'

import { presentPublicBracket, PUBLIC_BRACKET_UNAVAILABLE } from '../utils/publicBracket.js'

const props = defineProps({
  bracket: {
    default: null,
    validator: (value) => value == null || typeof value === 'object',
  },
  selectedRound: {
    type: String,
    default: '',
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

const emit = defineEmits(['select', 'retry'])

const isRateLimit = computed(() => props.errorKind === 'rate_limit')
const isFailure = computed(() => props.errorKind === 'network' || props.errorKind === 'malformed')
const unavailable = computed(() => props.bracket?.available === false)
const view = computed(() => (
  props.bracket?.available === true ? presentPublicBracket(props.bracket, props.selectedRound) : null
))
const blocks = computed(() => {
  if (!view.value) {
    return []
  }

  const items = [{ key: 'round', heading: view.value.roundLabel, matches: view.value.matches }]

  if (view.value.thirdPlace) {
    items.push({ key: 'third', heading: 'Tercer puesto', matches: [view.value.thirdPlace] })
  }

  return items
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

const chooseRound = (number) => {
  emit('select', number)
}
</script>

<template>
  <div
    v-if="!isRateLimit && !isFailure && (isLoading || bracket == null)"
    class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
    role="status"
    aria-busy="true"
  >
    <p class="text-sm text-slate-600 dark:text-slate-400">Cargando eliminatorias...</p>
    <div class="mt-3 h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-11 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
    <div class="mt-4 h-16 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
  </div>

  <div
    v-else-if="isFailure || isRateLimit"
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
      {{ isRateLimit ? 'Demasiadas consultas' : 'Sin conexión' }}
    </h2>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
      {{ isRateLimit ? 'Esperá un momento e intentá de nuevo.' : 'No se pudieron consultar las eliminatorias.' }}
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
    v-else-if="unavailable"
    class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    role="status"
  >
    <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
    <h2 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">Eliminatorias</h2>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
      {{ PUBLIC_BRACKET_UNAVAILABLE }}
    </p>
  </div>

  <section v-else-if="view" aria-labelledby="public-knockout-heading" class="min-w-0 space-y-3">
    <div class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="public-knockout-heading" class="text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100">
        Eliminatorias
      </h2>
      <div
        v-if="view.showSelector"
        class="mt-3 max-w-full overflow-x-auto overscroll-x-contain"
        data-round-scroller
      >
        <div
          class="inline-flex w-max gap-1 rounded-lg bg-slate-200/80 p-1 dark:bg-slate-800"
          role="tablist"
          aria-label="Rondas"
        >
          <button
            v-for="round in view.rounds"
            :key="round.number"
            type="button"
            role="tab"
            class="inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
            :class="round.selected
              ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
              : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
            :aria-selected="round.selected"
            @click="chooseRound(round.number)"
          >
            {{ round.label }}
          </button>
        </div>
      </div>
      <div
        v-for="(block, blockIndex) in blocks"
        :key="block.key"
        :class="blockIndex > 0 ? 'mt-4 border-t border-slate-200 pt-3 dark:border-slate-800' : 'mt-3'"
      >
        <h3 class="break-words text-base font-semibold text-slate-900 dark:text-slate-100">
          {{ block.heading }}
        </h3>
        <ul class="mt-3 space-y-2">
          <li
            v-for="game in block.matches"
            :key="game.key"
            class="min-w-0 rounded-md border p-2.5"
            :class="game.projected
              ? 'border-dashed border-slate-300 bg-slate-50 dark:border-slate-600 dark:bg-slate-950'
              : 'border-slate-200 dark:border-slate-700'"
          >
            <div class="flex items-baseline justify-between gap-2">
              <p v-if="game.matchLabel" class="min-w-0 text-sm font-medium text-slate-700 dark:text-slate-200">
                {{ game.matchLabel }}
              </p>
              <span
                v-if="game.projected"
                class="ml-auto shrink-0 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
              >
                Proyectado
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
                :key="`${game.key}-${index}`"
                class="grid items-baseline gap-x-2"
                :class="scoreGridClass(game)"
              >
                <p class="min-w-0 break-words text-sm leading-5 text-slate-800 dark:text-slate-200">
                  <span
                    :class="[
                      side.won ? 'font-semibold text-slate-950 dark:text-white' : '',
                      side.bye ? 'italic text-slate-600 dark:text-slate-300' : '',
                    ]"
                  >
                    {{ side.name }}
                  </span>
                  <span
                    v-if="side.origin"
                    class="mt-0.5 block text-xs leading-4 font-normal text-slate-500 not-italic dark:text-slate-400"
                  >
                    {{ side.origin }}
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
              <template v-for="(score, index) in game.points" :key="`${game.key}-set-${index}`">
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
      </div>
    </div>
  </section>
</template>
