<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

import PublicBracketMatch from './PublicBracketMatch.vue'

const props = defineProps({
  columns: {
    type: Array,
    default: () => [],
  },
  thirdPlace: {
    default: null,
    validator: (value) => value == null || typeof value === 'object',
  },
  selectedRound: {
    type: String,
    default: '',
  },
  lastRound: {
    type: String,
    default: '',
  },
  slotHeight: {
    type: String,
    default: '8.5rem',
  },
  restoreKey: {
    type: String,
    default: '',
  },
})

const emit = defineEmits(['open', 'restored'])

const root = ref(null)
const scroller = ref(null)
const overflow = ref('none')
let observer = null
let keepRestored = false

const scale = (roundIndex) => 2 ** roundIndex

const updateOverflow = () => {
  const node = scroller.value

  if (!node) {
    overflow.value = 'none'

    return
  }

  const start = node.scrollLeft > 1
  const end = node.scrollLeft + node.clientWidth < node.scrollWidth - 1

  if (start && end) {
    overflow.value = 'both'
  } else if (start) {
    overflow.value = 'start'
  } else if (end) {
    overflow.value = 'end'
  } else {
    overflow.value = 'none'
  }
}

const onKeydown = (event) => {
  const node = scroller.value
  const step = event.key === 'ArrowRight' ? 48 : event.key === 'ArrowLeft' ? -48 : 0

  if (!node || step === 0) {
    return
  }

  event.preventDefault()
  node.scrollBy({ left: step })
}

const restoreOrigin = () => {
  const key = props.restoreKey
  const card = key
    ? [...(root.value?.querySelectorAll('[data-slot]') ?? [])].find((node) => node.dataset.slot === key)
    : null

  if (!card) {
    return false
  }

  keepRestored = true
  card.scrollIntoView({ block: 'center', inline: 'center' })
  card.focus({ preventScroll: true })
  emit('restored')

  return true
}

const revealSelected = async (restore = false) => {
  await nextTick()

  if (!restore || !restoreOrigin()) {
    scroller.value?.querySelector('[data-selected="true"]')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    })
  }

  updateOverflow()
  requestAnimationFrame(() => updateOverflow())
}

watch(scroller, (node) => {
  observer?.disconnect()
  observer = null

  if (!node) {
    overflow.value = 'none'

    return
  }

  observer = new ResizeObserver(() => {
    updateOverflow()

    if (keepRestored) {
      return
    }

    node.querySelector('[data-selected="true"]')?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    })
  })
  observer.observe(node)
  revealSelected(true)
})

watch(() => props.selectedRound, () => {
  keepRestored = false
  revealSelected()
})

onBeforeUnmount(() => {
  observer?.disconnect()
})
</script>

<template>
  <div ref="root" class="mt-3 min-w-0">
    <div class="relative min-w-0">
      <div
        ref="scroller"
        tabindex="0"
        role="region"
        data-bracket-scroller
        :data-bracket-overflow="overflow"
        class="max-w-full overflow-x-auto overscroll-x-contain scroll-px-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-inset dark:focus-visible:ring-sky-300"
        aria-label="Llave eliminatoria"
        @scroll="updateOverflow"
        @keydown="onKeydown"
      >
        <div class="flex w-max items-start gap-7" :style="{ '--bracket-slot': slotHeight }">
          <section
            v-for="(column, roundIndex) in columns"
            :key="column.number"
            class="w-44 shrink-0"
            :data-bracket-round="column.number"
            :data-selected="column.number === selectedRound"
            :aria-label="column.label"
          >
            <h3
              class="mb-1 truncate text-center text-xs font-semibold uppercase tracking-wide"
              :class="column.number === selectedRound
                ? 'text-slate-950 dark:text-white'
                : 'text-slate-600 dark:text-slate-300'"
              :title="column.label"
            >
              {{ column.compactLabel }}
            </h3>
            <ol class="m-0 list-none p-0">
              <li
                v-for="item in column.matches"
                :key="item.game.key"
                class="relative"
                :style="{
                  '--bracket-cell': `calc(var(--bracket-slot) * ${scale(roundIndex)})`,
                  height: 'var(--bracket-cell)',
                }"
                :data-linked="item.linked ? 'true' : 'false'"
              >
                <PublicBracketMatch :game="item.game" @click="emit('open', column.number, item.game.key)" />
                <span
                  v-if="item.linked"
                  data-connector="h"
                  class="pointer-events-none absolute top-1/2 right-[-1.75rem] w-[1.75rem] border-t border-slate-600 dark:border-slate-300"
                  aria-hidden="true"
                />
                <span
                  v-if="item.pairStart"
                  data-connector="pair"
                  class="pointer-events-none absolute top-1/2 right-[-1.75rem] w-[1.75rem]"
                  :style="{ height: 'var(--bracket-cell)' }"
                  aria-hidden="true"
                >
                  <span class="absolute inset-y-0 right-0 border-l border-slate-600 dark:border-slate-300" />
                  <span class="absolute top-1/2 right-0 w-[1.75rem] translate-x-full border-t border-slate-600 dark:border-slate-300" />
                </span>
              </li>
            </ol>
          </section>
        </div>
      </div>
      <div
        v-if="overflow === 'start' || overflow === 'both'"
        class="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-white to-transparent dark:from-slate-900"
        aria-hidden="true"
      />
      <div
        v-if="overflow === 'end' || overflow === 'both'"
        class="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-white to-transparent dark:from-slate-900"
        aria-hidden="true"
      />
    </div>
    <section v-if="thirdPlace" class="mt-4 w-44 border-t border-slate-200 pt-3 dark:border-slate-800">
      <h3 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Tercer puesto</h3>
      <div class="relative mt-2">
        <PublicBracketMatch :game="thirdPlace" flow @click="emit('open', lastRound, thirdPlace.key)" />
      </div>
    </section>
  </div>
</template>
