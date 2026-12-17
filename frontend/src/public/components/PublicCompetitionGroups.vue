<script setup>
import { computed } from 'vue'
import { ExclamationTriangleIcon, InformationCircleIcon, SignalSlashIcon } from '@heroicons/vue/24/outline'

import PublicGroupGames from './PublicGroupGames.vue'
import PublicGroupStandings from './PublicGroupStandings.vue'
import {
  groupHeadline,
  groupQualificationLabel,
  publicParticipantBadge,
  selectedPublicGroup,
  showsGroupSelector,
  visibleParticipantName,
} from '../utils/publicCompetitionDisplay'
import { presentPublicGroupStandings, standingsCoverParticipants } from '../utils/publicGroupStandings.js'

const props = defineProps({
  competitionType: {
    type: String,
    default: '',
  },
  groups: {
    default: null,
    validator: (value) => value == null || Array.isArray(value),
  },
  selectedGroupId: {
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

const selected = computed(() => selectedPublicGroup(props.groups, props.selectedGroupId))
const showSelector = computed(() => showsGroupSelector(props.groups))
const heading = computed(() => (showSelector.value ? 'Fase de grupos' : selected.value?.name || ''))
const headline = computed(() => groupHeadline(selected.value, props.competitionType))
const qualification = computed(() => groupQualificationLabel(selected.value?.standings?.qualified_per_group))
const participants = computed(() => {
  const list = Array.isArray(selected.value?.participants) ? selected.value.participants : []

  return list.map((participant) => ({
    entryId: participant.entry_id,
    name: visibleParticipantName(participant.display_name),
    badge: publicParticipantBadge(participant.status),
  }))
})
const standingsVisible = computed(() => presentPublicGroupStandings(selected.value).visible)
const showParticipantList = computed(() => participants.value.length > 0 && !standingsCoverParticipants(selected.value))
const isRateLimit = computed(() => props.errorKind === 'rate_limit')
const isFailure = computed(() => props.errorKind === 'network' || props.errorKind === 'malformed')

const badgeClass = (code) => {
  if (code === 'withdrawn') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200'
  }

  return 'bg-red-100 text-red-800 dark:bg-red-900/50 dark:text-red-200'
}

const chooseGroup = (event) => {
  emit('select', event.target.value)
}
</script>

<template>
  <div
    v-if="!isRateLimit && !isFailure && (isLoading || groups == null)"
    class="animate-pulse motion-reduce:animate-none rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900"
    role="status"
    aria-busy="true"
  >
    <p class="text-sm text-slate-600 dark:text-slate-400">Cargando grupos...</p>
    <div class="mt-3 h-6 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
    <div class="mt-3 h-11 w-full rounded-md bg-slate-200 dark:bg-slate-800" />
    <div class="mt-4 h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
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
      {{ isRateLimit ? 'Esperá un momento e intentá de nuevo.' : 'No se pudieron consultar los grupos.' }}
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
    v-else-if="groups.length === 0"
    class="rounded-lg border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
    role="status"
  >
    <InformationCircleIcon class="h-6 w-6 text-slate-400" aria-hidden="true" />
    <h2 class="mt-2 text-base font-semibold text-slate-900 dark:text-slate-100">Sin grupos</h2>
    <p class="mt-1 text-sm leading-5 text-slate-600 dark:text-slate-400">Todavía no hay grupos para consultar.</p>
  </div>

  <section v-else-if="selected" aria-labelledby="public-group-heading" class="min-w-0 space-y-3">
    <div class="rounded-lg border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
      <h2 id="public-group-heading" class="break-words text-lg font-semibold leading-snug text-slate-900 dark:text-slate-100">
        {{ heading }}
      </h2>
      <select
        v-if="showSelector"
        class="mt-3 block w-full min-h-11 rounded-md border border-slate-300 bg-white px-3 text-base text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100 dark:focus-visible:ring-sky-300"
        aria-label="Grupo"
        :title="selected.name"
        :value="String(selected.id)"
        @change="chooseGroup"
      >
        <option v-for="group in groups" :key="group.id" :value="String(group.id)">
          {{ group.name }}
        </option>
      </select>
      <p class="mt-3 break-words text-sm text-slate-600 dark:text-slate-300">
        {{ headline }}<span v-if="qualification"> · {{ qualification }}</span>
      </p>
      <p v-if="participants.length === 0" class="mt-3 text-sm leading-5 text-slate-600 dark:text-slate-400">
        Este grupo no tiene participantes.
      </p>
      <ul v-else-if="showParticipantList" aria-label="Participantes" class="mt-3 divide-y divide-slate-100 dark:divide-slate-800">
        <li
          v-for="participant in participants"
          :key="participant.entryId"
          class="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
        >
          <span class="min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100">
            {{ participant.name }}
          </span>
          <span
            v-if="participant.badge"
            class="shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold"
            :class="badgeClass(participant.badge.code)"
          >
            {{ participant.badge.label }}
          </span>
        </li>
      </ul>
    </div>
    <div class="grid grid-cols-1 items-start gap-3 lg:grid-cols-[minmax(0,0.45fr)_minmax(0,0.55fr)]">
      <PublicGroupStandings :group="selected" />
      <div class="min-w-0" :class="standingsVisible ? '' : 'lg:col-span-2'">
        <PublicGroupGames :group="selected" />
      </div>
    </div>
  </section>
</template>
