<script setup>
import { computed } from 'vue'
import { ExclamationCircleIcon, ExclamationTriangleIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'

import { publicErrorCopy } from '../utils/publicErrorCopy'

const props = defineProps({
  kind: {
    type: String,
    required: true,
  },
  subject: {
    type: String,
    required: true,
  },
  headingLevel: {
    type: Number,
    default: 2,
    validator: (value) => [1, 2, 3].includes(value),
  },
})

const emit = defineEmits(['retry'])

const copy = computed(() => publicErrorCopy(props.kind, props.subject))
const heading = computed(() => `h${props.headingLevel}`)
const icon = computed(() => {
  if (copy.value?.kind === 'rate_limit') {
    return ExclamationTriangleIcon
  }

  return copy.value?.kind === 'network' ? SignalSlashIcon : ExclamationCircleIcon
})
</script>

<template>
  <div
    v-if="copy"
    class="rounded-lg border bg-white p-4 dark:bg-slate-900"
    :class="copy.tone === 'warning' ? 'border-amber-200 dark:border-amber-900' : 'border-red-200 dark:border-red-900'"
    role="alert"
    :data-error-kind="copy.kind"
  >
    <component
      :is="icon"
      class="h-6 w-6"
      :class="copy.tone === 'warning' ? 'text-amber-600 dark:text-amber-300' : 'text-red-600 dark:text-red-300'"
      aria-hidden="true"
    />
    <component
      :is="heading"
      class="mt-2 font-semibold text-slate-900 dark:text-slate-100"
      :class="headingLevel === 1 ? 'text-lg' : 'text-base'"
    >
      {{ copy.title }}
    </component>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">{{ copy.message }}</p>
    <button
      type="button"
      class="mt-3 inline-flex min-h-11 items-center rounded-md bg-slate-900 px-3 text-sm font-medium text-white hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 focus-visible:ring-offset-2 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-300 dark:focus-visible:ring-sky-300"
      @click="emit('retry')"
    >
      Reintentar
    </button>
  </div>
</template>
