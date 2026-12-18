<script setup>
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { EllipsisVerticalIcon, MoonIcon, SunIcon, TrophyIcon } from '@heroicons/vue/24/outline'

import { useTheme } from '../composables/useTheme'
import { APP_BRAND_TITLE } from '../shared/constants/navigation'

const { theme, toggle } = useTheme()
const isDarkMode = computed(() => theme.value === 'dark')
const themeLabel = computed(() => (isDarkMode.value ? 'Activar modo claro' : 'Activar modo oscuro'))
const menuOpen = ref(false)
const menuRoot = ref(null)
const menuToggle = ref(null)

const closeMenu = ({ restoreFocus = false } = {}) => {
  menuOpen.value = false

  if (restoreFocus) {
    menuToggle.value?.focus()
  }
}

const onPointerDown = (event) => {
  if (!menuRoot.value?.contains(event.target)) {
    closeMenu()
  }
}

const onMenuKeydown = (event) => {
  if (event.key === 'Escape' && menuOpen.value) {
    event.preventDefault()
    closeMenu({ restoreFocus: true })
  }
}

const onMenuFocusOut = (event) => {
  if (event.relatedTarget && !menuRoot.value?.contains(event.relatedTarget)) {
    closeMenu()
  }
}

watch(menuOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', onPointerDown)
  } else {
    document.removeEventListener('pointerdown', onPointerDown)
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onPointerDown)
})
</script>

<template>
  <div class="min-h-screen bg-slate-100 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
    <header class="border-b border-slate-800 bg-slate-900 text-white">
      <div class="mx-auto flex w-full max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
        <div class="flex min-w-0 items-center gap-2">
          <span class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-400/15 text-sky-300">
            <TrophyIcon class="h-5 w-5" aria-hidden="true" />
          </span>
          <p class="truncate text-base font-semibold tracking-tight">{{ APP_BRAND_TITLE }}</p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <button
            type="button"
            class="inline-flex h-11 w-11 items-center justify-center rounded-md text-slate-200 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
            :aria-label="themeLabel"
            @click="toggle"
          >
            <SunIcon v-if="isDarkMode" class="h-5 w-5" aria-hidden="true" />
            <MoonIcon v-else class="h-5 w-5" aria-hidden="true" />
          </button>
          <div ref="menuRoot" class="relative" @keydown="onMenuKeydown" @focusout="onMenuFocusOut">
            <button
              ref="menuToggle"
              type="button"
              class="inline-flex h-11 w-11 items-center justify-center rounded-md text-slate-300 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-300"
              aria-label="Más opciones"
              :aria-expanded="menuOpen"
              aria-controls="public-more-options"
              @click="menuOpen = !menuOpen"
            >
              <EllipsisVerticalIcon class="h-5 w-5" aria-hidden="true" />
            </button>
            <div
              v-show="menuOpen"
              id="public-more-options"
              class="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-slate-200 bg-white p-1 text-slate-900 shadow-sm dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            >
              <RouterLink
                to="/tournaments"
                class="flex min-h-11 items-center rounded-md px-3 text-sm font-medium hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:hover:bg-slate-800 dark:focus-visible:ring-sky-300"
              >
                Administración
              </RouterLink>
            </div>
          </div>
        </div>
      </div>
    </header>
    <main class="mx-auto w-full min-w-0 max-w-5xl px-4 py-4">
      <slot />
    </main>
  </div>
</template>
