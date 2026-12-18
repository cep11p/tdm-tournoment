<script setup>
import { onUnmounted, watchEffect } from 'vue'
import { InformationCircleIcon } from '@heroicons/vue/24/outline'

import { PUBLIC_BASE_TITLE, publicUnavailableTitle } from '../utils/publicDocumentTitle'

watchEffect(() => {
  document.title = publicUnavailableTitle()
})

onUnmounted(() => {
  document.title = PUBLIC_BASE_TITLE
})
</script>

<template>
  <section class="min-w-0">
    <div
      class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
      role="status"
    >
      <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
      <h1 class="mt-2 text-lg font-semibold text-slate-900 dark:text-slate-100">Consulta no disponible</h1>
      <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">
        Esta dirección no corresponde a una consulta pública. Revisá el enlace que recibiste.
      </p>
    </div>
  </section>
</template>
