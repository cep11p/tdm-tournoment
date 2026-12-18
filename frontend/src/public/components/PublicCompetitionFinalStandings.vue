<script setup>
defineProps({
  standings: {
    type: Array,
    required: true,
  },
})

const toneClass = (tone) => {
  if (tone === 'gold') {
    return 'border-l-amber-500'
  }

  if (tone === 'silver') {
    return 'border-l-slate-400'
  }

  if (tone === 'bronze') {
    return 'border-l-orange-700 dark:border-l-orange-500'
  }

  return 'border-l-transparent'
}
</script>

<template>
  <section aria-labelledby="public-standings-heading">
    <h3 id="public-standings-heading" class="text-base font-semibold text-slate-900 dark:text-slate-100">
      Clasificación final
    </h3>
    <div class="mt-2 overflow-hidden rounded-lg border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <table class="w-full table-fixed border-collapse text-sm">
        <caption class="sr-only">Clasificación final oficial</caption>
        <thead>
          <tr class="text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            <th scope="col" class="w-28 px-2 py-2">Posición</th>
            <th scope="col" class="px-2 py-2">Participante</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="row in standings"
            :key="row.entryId"
            class="border-t"
            :class="[
              row.bandStart ? 'border-t-2 border-slate-300 dark:border-slate-600' : 'border-slate-100 dark:border-slate-800',
              row.tied ? 'bg-slate-50 dark:bg-slate-950/50' : '',
            ]"
            :data-band="row.band"
            :data-band-start="row.bandStart ? 'true' : 'false'"
            :data-tone="row.tone || 'none'"
          >
            <th
              scope="row"
              class="border-l-4 px-2 py-2 text-left font-semibold tabular-nums text-slate-900 dark:text-slate-100"
              :class="toneClass(row.tone)"
            >
              {{ row.label }}
            </th>
            <td class="px-2 py-2">
              <p class="break-words font-medium leading-5 text-slate-900 dark:text-slate-100">
                <template v-if="row.parts.length < 2">{{ row.text }}</template>
                <template v-else>
                  <span class="sr-only">{{ row.text }}</span>
                  <span
                    v-for="(part, index) in row.parts"
                    :key="index"
                    aria-hidden="true"
                    class="block"
                  >{{ part }}</span>
                </template>
              </p>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>
