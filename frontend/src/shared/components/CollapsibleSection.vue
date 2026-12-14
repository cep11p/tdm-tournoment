<script setup>
import { ChevronDownIcon } from '@heroicons/vue/24/outline'

defineProps({
  title: {
    type: String,
    required: true,
  },
  summary: {
    type: String,
    default: '',
  },
  expanded: {
    type: Boolean,
    default: false,
  },
  panelId: {
    type: String,
    required: true,
  },
})

defineEmits(['toggle'])
</script>

<template>
  <section
    class="overflow-hidden rounded-md border border-slate-200 bg-white text-sm dark:border-slate-700 dark:bg-slate-900"
  >
    <div class="flex items-start gap-2 p-2 pr-3 sm:p-0 sm:pr-3">
      <h2 class="m-0 min-w-0 flex-1 text-sm font-medium">
        <button
          :id="`${panelId}-toggle`"
          type="button"
          class="flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-md p-2 text-left text-sm transition hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 dark:hover:bg-slate-800/50 dark:focus-visible:ring-slate-500 dark:focus-visible:ring-offset-slate-900 sm:p-4"
          :aria-expanded="expanded ? 'true' : 'false'"
          :aria-controls="panelId"
          @click="$emit('toggle')"
        >
          <span
            v-if="$slots.icon"
            class="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-slate-100 ring-1 ring-slate-200 dark:bg-slate-800/80 dark:ring-slate-600"
          >
            <slot name="icon" />
          </span>

          <span class="min-w-0 flex-1 text-left">
            <span class="flex flex-wrap items-center gap-2">
              <span class="font-medium text-slate-900 dark:text-slate-100">{{ title }}</span>
              <slot name="badges" />
            </span>
            <span
              v-if="summary"
              class="mt-0.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              {{ summary }}
            </span>
            <slot name="summary" />
          </span>

          <ChevronDownIcon
            class="h-5 w-5 shrink-0 text-slate-400 transition-transform duration-200"
            :class="expanded ? 'rotate-180' : ''"
            aria-hidden="true"
          />
        </button>
      </h2>

      <div
        v-if="$slots.actions"
        class="mt-2 flex shrink-0 flex-wrap items-center gap-2 sm:mt-3"
        @click.stop
      >
        <slot name="actions" />
      </div>
    </div>

    <div
      v-show="expanded"
      :id="panelId"
      role="region"
      :aria-labelledby="`${panelId}-toggle`"
      class="border-t border-slate-200 dark:border-slate-700"
    >
      <slot />
    </div>
  </section>
</template>
