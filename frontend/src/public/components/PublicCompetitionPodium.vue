<script setup>
defineProps({
  podium: {
    type: Object,
    required: true,
  },
})
</script>

<template>
  <section aria-labelledby="public-podium-heading">
    <h3 id="public-podium-heading" class="text-sm font-semibold text-slate-900 dark:text-slate-100">
      Podio
    </h3>
    <ol
      class="mt-2 flex flex-col gap-2 md:grid md:items-end md:gap-3"
      :class="podium.thirds.length ? 'md:grid-cols-3' : 'md:grid-cols-2'"
    >
      <li
        class="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 dark:border-amber-500 dark:bg-amber-950/40 md:row-start-1 md:p-4"
        :class="podium.thirds.length ? 'md:col-start-2' : ''"
        data-place="champion"
      >
        <p class="text-xs font-semibold uppercase tracking-wide text-amber-900 dark:text-amber-200">Campeón</p>
        <p class="text-sm font-semibold text-amber-950 dark:text-amber-50">1.º</p>
        <p class="mt-1 break-words text-base font-semibold leading-5 text-slate-900 dark:text-slate-50">
          <template v-if="podium.champion.parts.length < 2">{{ podium.champion.text }}</template>
          <template v-else>
            <span class="sr-only">{{ podium.champion.text }}</span>
            <span
              v-for="(part, index) in podium.champion.parts"
              :key="index"
              aria-hidden="true"
              class="block"
            >{{ part }}</span>
          </template>
        </p>
      </li>
      <li
        class="rounded-lg border border-slate-300 bg-slate-50 p-3 dark:border-slate-500 dark:bg-slate-800/80 md:row-start-1"
        :class="podium.thirds.length ? 'md:col-start-1' : ''"
        data-place="runner-up"
      >
        <p class="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300">Subcampeón</p>
        <p class="text-sm font-semibold text-slate-800 dark:text-slate-100">2.º</p>
        <p class="mt-1 break-words text-sm font-medium leading-5 text-slate-900 dark:text-slate-50">
          <template v-if="podium.runnerUp.parts.length < 2">{{ podium.runnerUp.text }}</template>
          <template v-else>
            <span class="sr-only">{{ podium.runnerUp.text }}</span>
            <span
              v-for="(part, index) in podium.runnerUp.parts"
              :key="index"
              aria-hidden="true"
              class="block"
            >{{ part }}</span>
          </template>
        </p>
      </li>
      <li
        v-if="podium.thirds.length"
        class="rounded-lg border border-orange-300 bg-orange-50 p-3 dark:border-orange-700 dark:bg-orange-950/40 md:col-start-3 md:row-start-1"
        data-place="third"
      >
        <p class="text-xs font-semibold uppercase tracking-wide text-orange-900 dark:text-orange-200">
          {{ podium.shared ? 'Tercer puesto compartido' : 'Tercer puesto' }}
        </p>
        <p class="text-sm font-semibold text-orange-950 dark:text-orange-50">3.º</p>
        <div class="mt-1 space-y-2">
          <p
            v-for="third in podium.thirds"
            :key="third.entryId"
            class="break-words text-sm font-medium leading-5 text-slate-900 dark:text-slate-50"
          >
            <template v-if="third.parts.length < 2">{{ third.text }}</template>
            <template v-else>
              <span class="sr-only">{{ third.text }}</span>
              <span
                v-for="(part, index) in third.parts"
                :key="index"
                aria-hidden="true"
                class="block"
              >{{ part }}</span>
            </template>
          </p>
        </div>
      </li>
    </ol>
  </section>
</template>
