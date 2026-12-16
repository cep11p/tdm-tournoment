<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'

import { useTheme } from '../composables/useTheme'
import { APP_BRAND_TITLE, THEME_LABEL_DARK, THEME_LABEL_LIGHT } from '../shared/constants/navigation'

const { theme, toggle } = useTheme()
const isDarkMode = computed(() => theme.value === 'dark')
</script>

<template>
  <div class="min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
    <header
      class="border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
    >
      <div class="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-4">
        <p class="text-lg font-bold text-slate-900 dark:text-slate-100">{{ APP_BRAND_TITLE }}</p>
        <div class="flex items-center gap-2">
          <RouterLink
            to="/tournaments"
            class="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Administración
          </RouterLink>
          <button
            type="button"
            class="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            @click="toggle"
          >
            {{ isDarkMode ? THEME_LABEL_DARK : THEME_LABEL_LIGHT }}
          </button>
        </div>
      </div>
    </header>
    <main class="mx-auto w-full max-w-3xl px-4 py-6">
      <slot />
    </main>
  </div>
</template>
