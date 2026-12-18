<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { ExclamationTriangleIcon, InformationCircleIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'

import { presentPublicBracket, presentPublicBracketTree, PUBLIC_BRACKET_UNAVAILABLE } from '../utils/publicBracket.js'
import PublicBracketTree from './PublicBracketTree.vue'
import PublicGameCard from './PublicGameCard.vue'

const props = defineProps({
  bracket: {
    default: null,
    validator: (value) => value == null || typeof value === 'object',
  },
  selectedRound: {
    type: String,
    default: '',
  },
  presentation: {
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

const emit = defineEmits(['select', 'retry', 'present', 'open'])

const isRateLimit = computed(() => props.errorKind === 'rate_limit')
const isFailure = computed(() => props.errorKind === 'network' || props.errorKind === 'malformed')
const unavailable = computed(() => props.bracket?.available === false)
const view = computed(() => (
  props.bracket?.available === true ? presentPublicBracket(props.bracket, props.selectedRound) : null
))
const tree = computed(() => (
  props.bracket?.available === true ? presentPublicBracketTree(props.bracket) : null
))
const bracketPresentation = computed(() => props.presentation === 'bracket')
const blocks = computed(() => {
  if (!view.value) {
    return []
  }

  const items = [{
    key: 'round',
    heading: view.value.roundLabel,
    meta: view.value.roundMeta,
    matches: view.value.matches,
  }]

  if (view.value.thirdPlace) {
    items.push({
      key: 'third',
      heading: 'Tercer puesto',
      meta: view.value.thirdMeta,
      matches: [view.value.thirdPlace],
    })
  }

  return items
})

const scroller = ref(null)
const overflow = ref('none')
let observer = null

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

const revealSelected = async () => {
  await nextTick()
  scroller.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({
    block: 'nearest',
    inline: 'nearest',
  })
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
  })
  observer.observe(node)
  revealSelected()
})

watch(
  () => view.value?.rounds?.find((round) => round.selected)?.number ?? '',
  () => {
    revealSelected()
  },
)

onBeforeUnmount(() => {
  observer?.disconnect()
})

const chooseRound = (number) => {
  emit('select', number)
}

const root = ref(null)
const focusKey = ref('')

const openMatch = (roundNumber, key) => {
  focusKey.value = key
  emit('open', roundNumber)
}

watch([focusKey, bracketPresentation, () => props.selectedRound], async () => {
  if (!focusKey.value || bracketPresentation.value) {
    return
  }

  const key = focusKey.value

  focusKey.value = ''
  await nextTick()
  const node = [...(root.value?.querySelectorAll('[data-game-key]') ?? [])]
    .find((item) => item.dataset.gameKey === key)

  node?.scrollIntoView({ block: 'center' })
  node?.focus({ preventScroll: true })
})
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

  <section v-else-if="view" ref="root" aria-labelledby="public-knockout-heading" class="min-w-0 space-y-3">
    <div class="min-w-0 rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="public-knockout-heading" class="text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100">
        Eliminatorias
      </h2>
      <div
        class="mt-3 inline-flex gap-1 rounded-lg bg-slate-200/80 p-1 dark:bg-slate-800"
        role="tablist"
        aria-label="Presentación"
      >
        <button
          type="button"
          role="tab"
          class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
          :class="bracketPresentation
            ? 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'
            : 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'"
          :aria-selected="!bracketPresentation"
          @click="emit('present', '')"
        >
          Por rondas
        </button>
        <button
          type="button"
          role="tab"
          class="inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-100 dark:focus-visible:ring-sky-300 dark:focus-visible:ring-offset-slate-950"
          :class="bracketPresentation
            ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-950 dark:text-slate-100'
            : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-slate-100'"
          :aria-selected="bracketPresentation"
          @click="emit('present', 'bracket')"
        >
          Llave
        </button>
      </div>
      <div v-if="view.showSelector" class="relative mt-3 min-w-0">
        <div
          ref="scroller"
          data-round-scroller
          :data-round-overflow="overflow"
          class="max-w-full overflow-x-auto overscroll-x-contain scroll-px-4"
          @scroll="updateOverflow"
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
              :aria-label="round.label"
              :title="round.label"
              @click="chooseRound(round.number)"
            >
              {{ round.compactLabel }}
            </button>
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
      <PublicBracketTree
        v-if="bracketPresentation && tree"
        :columns="tree.columns"
        :third-place="tree.thirdPlace"
        :selected-round="selectedRound"
        :last-round="tree.lastRound"
        :slot-height="tree.slot"
        @open="openMatch"
      />
      <template v-else>
      <div
        v-for="(block, blockIndex) in blocks"
        :key="block.key"
        :class="blockIndex > 0 ? 'mt-4 border-t border-slate-200 pt-3 dark:border-slate-800' : 'mt-3'"
      >
        <h3 class="break-words text-base font-semibold text-slate-900 dark:text-slate-100">
          {{ block.heading }}
        </h3>
        <p v-if="block.meta" class="mt-0.5 break-words text-sm text-slate-600 dark:text-slate-300">
          {{ block.meta }}
        </p>
        <ul
          data-match-list
          class="mt-3 grid grid-cols-1 items-start gap-2"
          :class="block.matches.length > 1 ? 'lg:grid-cols-2 lg:gap-3' : ''"
        >
          <PublicGameCard
            v-for="game in block.matches"
            :key="game.key"
            :game="game"
            :data-game-key="game.key"
            tabindex="-1"
            class="scroll-mt-4 focus:outline-none focus:ring-2 focus:ring-sky-600 dark:focus:ring-sky-300"
          />
        </ul>
      </div>
      </template>
    </div>
  </section>
</template>
