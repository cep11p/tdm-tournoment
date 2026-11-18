<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import {
  BREADCRUMB_BRACKET,
  BREADCRUMB_RANKINGS,
  BREADCRUMB_RATING_SYSTEMS,
  BREADCRUMB_TABLE_ALLOCATION,
  BREADCRUMB_TOURNAMENTS,
} from '../shared/constants/navigation'

const props = defineProps({
  context: {
    type: Object,
    default: () => ({}),
  },
})

const route = useRoute()

const breadcrumbItems = computed(() => {
  const context = props.context || {}

  const tournamentId = context.tournamentId
  const tournamentName = context.tournamentName
  const competitionId = context.competitionId ?? route.params.id
  const competitionName = context.competitionName
  const groupId = context.groupId ?? route.params.id
  const groupName = context.groupName
  const gameId = context.gameId ?? route.params.id
  const gameName = context.gameName

  if (route.name === 'rankings.index') {
    return [{ label: BREADCRUMB_RANKINGS }]
  }

  if (route.name === 'rating-systems.index') {
    return [{ label: BREADCRUMB_RATING_SYSTEMS }]
  }

  if (route.name === 'rating-systems.versions') {
    const systemName = context.ratingSystemName || `Sistema #${route.params.id}`

    return [
      { label: BREADCRUMB_RATING_SYSTEMS, to: '/rating-systems' },
      { label: `Versiones de ${systemName}` },
    ]
  }

  if (route.name === 'rating-systems.versions.edit') {
    return [
      { label: BREADCRUMB_RATING_SYSTEMS, to: '/rating-systems' },
      {
        label: context.ratingSystemName || `Sistema #${route.params.id}`,
        to: `/rating-systems/${route.params.id}/versions`,
      },
      {
        label: context.ratingVersionNumber
          ? `Versión ${context.ratingVersionNumber}`
          : 'Versión',
      },
    ]
  }

  if (route.name === 'rankings.show') {
    return [
      { label: BREADCRUMB_RANKINGS, to: '/rankings' },
      {
        label: context.rankingName || `Ranking #${route.params.id}`,
      },
    ]
  }

  if (route.name === 'rankings.rules') {
    return [
      { label: BREADCRUMB_RANKINGS, to: '/rankings' },
      {
        label: context.rankingName || `Ranking #${route.params.id}`,
        to: `/rankings/${route.params.id}`,
      },
      { label: 'Reglas' },
    ]
  }

  if (route.name === 'rankings.player') {
    return [
      { label: BREADCRUMB_RANKINGS, to: '/rankings' },
      {
        label: context.rankingName || `Ranking #${route.params.id}`,
        to: `/rankings/${route.params.id}`,
      },
      {
        label: context.playerName || `Jugador #${route.params.playerId}`,
      },
    ]
  }

  const items = [{ label: BREADCRUMB_TOURNAMENTS, to: '/tournaments' }]

  switch (route.name) {
    case 'tournaments-detail':
      items.push({
        label: tournamentName || `Torneo #${route.params.id}`,
      })
      break

    case 'tournaments-table-allocation':
      items.push({
        label: tournamentName || `Torneo #${route.params.id}`,
        to: `/tournaments/${route.params.id}`,
      })
      items.push({ label: BREADCRUMB_TABLE_ALLOCATION })
      break

    case 'competitions-detail':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      items.push({
        label: competitionName || `Competencia #${competitionId}`,
      })
      break

    case 'competitions-registrations':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      items.push({
        label: competitionName || `Competencia #${competitionId}`,
        to: `/competitions/${competitionId}`,
      })
      items.push({ label: 'Inscripciones' })
      break

    case 'groups-detail':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      if (competitionId) {
        items.push({
          label: competitionName || `Competencia #${competitionId}`,
          to: `/competitions/${competitionId}`,
        })
      }

      items.push({
        label: groupName || `Grupo #${groupId}`,
      })
      break

    case 'groups-standings':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      if (competitionId) {
        items.push({
          label: competitionName || `Competencia #${competitionId}`,
          to: `/competitions/${competitionId}`,
        })
      }

      items.push({
        label: groupName || `Grupo #${groupId}`,
        to: `/groups/${groupId}`,
      })
      items.push({
        label: 'Posiciones',
      })
      break

    case 'games-detail':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      if (competitionId) {
        items.push({
          label: competitionName || `Competencia #${competitionId}`,
          to: `/competitions/${competitionId}`,
        })
        items.push({
          label: 'Partidos',
          to: `/competitions/${competitionId}/games`,
        })
      }

      items.push({
        label: gameName || `Partido #${gameId}`,
      })
      break

    case 'competitions-bracket':
      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      items.push({
        label: competitionName || `Competencia #${competitionId}`,
        to: `/competitions/${competitionId}`,
      })
      items.push({ label: BREADCRUMB_BRACKET })
      break

    case 'team-ties-detail': {
      const teamTieLabel = context.teamTieLabel || 'Enfrentamiento'

      if (tournamentId) {
        items.push({
          label: tournamentName || `Torneo #${tournamentId}`,
          to: `/tournaments/${tournamentId}`,
        })
      }

      if (competitionId) {
        items.push({
          label: competitionName || `Competencia #${competitionId}`,
          to: `/competitions/${competitionId}`,
        })
      }

      if (context.groupId) {
        items.push({
          label: context.groupName || `Grupo #${context.groupId}`,
          to: `/groups/${context.groupId}`,
        })
      } else if (route.name === 'team-ties-detail' && competitionId) {
        items.push({
          label: BREADCRUMB_BRACKET,
          to: `/competitions/${competitionId}/bracket`,
        })
      }

      items.push({ label: teamTieLabel })
      break
    }

    default:
      break
  }

  return items
})
</script>

<template>
  <nav aria-label="breadcrumb" class="text-sm text-slate-500 dark:text-slate-400">
    <ol class="flex flex-wrap items-center gap-2">
      <li v-for="(item, index) in breadcrumbItems" :key="`${item.label}-${index}`" class="flex items-center gap-2">
        <RouterLink
          v-if="item.to && index !== breadcrumbItems.length - 1"
          :to="item.to"
          class="hover:text-slate-900 hover:underline dark:hover:text-slate-100"
        >
          {{ item.label }}
        </RouterLink>
        <span v-else class="font-medium text-slate-700 dark:text-slate-200">{{ item.label }}</span>

        <span v-if="index !== breadcrumbItems.length - 1" class="text-slate-400 dark:text-slate-500">/</span>
      </li>
    </ol>
  </nav>
</template>
