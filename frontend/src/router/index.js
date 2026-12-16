import { createRouter, createWebHistory } from 'vue-router'

import PublicCompetitionView from '../public/views/PublicCompetitionView.vue'
import PublicTournamentView from '../public/views/PublicTournamentView.vue'
import DashboardView from '../views/DashboardView.vue'
import ForbiddenView from '../views/ForbiddenView.vue'
import TournamentListView from '../tournaments/views/TournamentListView.vue'
import TournamentCreateView from '../tournaments/views/TournamentCreateView.vue'
import TournamentDetailView from '../tournaments/views/TournamentDetailView.vue'
import TournamentTableAllocationView from '../tournaments/views/TournamentTableAllocationView.vue'
import CompetitionCreateView from '../competitions/views/CompetitionCreateView.vue'
import CompetitionDetailView from '../competitions/views/CompetitionDetailView.vue'
import CompetitionGroupsPrintView from '../competitions/views/CompetitionGroupsPrintView.vue'
import CompetitionEditView from '../competitions/views/CompetitionEditView.vue'
import RegistrationListView from '../registrations/views/RegistrationListView.vue'
import GroupDetailView from '../groups/views/GroupDetailView.vue'
import GroupPrintView from '../groups/views/GroupPrintView.vue'
import GameListView from '../games/views/GameListView.vue'
import GameDetailView from '../games/views/GameDetailView.vue'
import TeamTieDetailView from '../team-ties/views/TeamTieDetailView.vue'
import TeamTiePrintView from '../team-ties/views/TeamTiePrintView.vue'
import GroupStandingsView from '../standings/views/GroupStandingsView.vue'
import CompetitionBracketView from '../brackets/views/CompetitionBracketView.vue'
import BracketPrintView from '../brackets/views/BracketPrintView.vue'
import PlayerListView from '../players/views/PlayerListView.vue'
import PlayerCreateView from '../players/views/PlayerCreateView.vue'
import PlayerEditView from '../players/views/PlayerEditView.vue'
import RankingListView from '../rankings/views/RankingListView.vue'
import RankingDetailView from '../rankings/views/RankingDetailView.vue'
import RankingPlayerHistoryView from '../rankings/views/RankingPlayerHistoryView.vue'
import RankingRulesView from '../rankings/views/RankingRulesView.vue'
import RatingSystemListView from '../ratings/views/RatingSystemListView.vue'
import RatingRuleVersionListView from '../ratings/views/RatingRuleVersionListView.vue'
import RatingRuleVersionFormView from '../ratings/views/RatingRuleVersionFormView.vue'

const routes = [
  {
    path: '/p/:publicId',
    name: 'public-tournament',
    component: PublicTournamentView,
    meta: {
      public: true,
      requiresAuth: false,
    },
  },
  {
    path: '/p/:publicId/competitions/:competitionId',
    name: 'public-competition',
    component: PublicCompetitionView,
    meta: {
      public: true,
      requiresAuth: false,
    },
  },
  {
    path: '/',
    name: 'dashboard',
    component: DashboardView,
  },
  {
    path: '/forbidden',
    name: 'forbidden',
    component: ForbiddenView,
    meta: { requiresAuth: true },
  },
  {
    path: '/tournaments',
    name: 'tournaments',
    component: TournamentListView,
  },
  {
    path: '/tournaments/create',
    name: 'tournaments-create',
    component: TournamentCreateView,
    meta: { permission: 'tournaments.manage' },
  },
  {
    path: '/tournaments/:id',
    name: 'tournaments-detail',
    component: TournamentDetailView,
  },
  {
    path: '/tournaments/:id/table-allocation',
    name: 'tournaments-table-allocation',
    component: TournamentTableAllocationView,
    meta: { permission: 'groups.manage', requiresTableAllocation: true },
  },
  {
    path: '/tournaments/:id/competitions',
    redirect: (to) => `/tournaments/${to.params.id}`,
  },
  {
    path: '/tournaments/:id/competitions/create',
    name: 'competitions-create',
    component: CompetitionCreateView,
    meta: { permission: 'competitions.manage' },
  },
  {
    path: '/competitions/:id',
    name: 'competitions-detail',
    component: CompetitionDetailView,
  },
  {
    path: '/competitions/:id/edit',
    name: 'competitions-edit',
    component: CompetitionEditView,
    meta: { permission: 'competitions.manage' },
  },
  {
    path: '/competitions/:id/registrations',
    name: 'competitions-registrations',
    component: RegistrationListView,
  },
  {
    path: '/competitions/:id/groups',
    redirect: (to) => `/competitions/${to.params.id}`,
  },
  {
    path: '/competitions/:id/groups/print',
    name: 'competitions-groups-print',
    component: CompetitionGroupsPrintView,
    meta: { print: true },
  },
  {
    path: '/competitions/:id/games',
    name: 'competitions-games',
    component: GameListView,
  },
  {
    path: '/competitions/:id/bracket',
    name: 'competitions-bracket',
    component: CompetitionBracketView,
  },
  {
    path: '/competitions/:id/bracket/print',
    name: 'competitions-bracket-print',
    component: BracketPrintView,
    meta: { print: true },
  },
  {
    path: '/groups/:id',
    name: 'groups-detail',
    component: GroupDetailView,
  },
  {
    path: '/groups/:id/print',
    name: 'groups-print',
    component: GroupPrintView,
    meta: { print: true },
  },
  {
    path: '/groups/:id/standings',
    name: 'groups-standings',
    component: GroupStandingsView,
  },
  {
    path: '/team-ties/:id',
    name: 'team-ties-detail',
    component: TeamTieDetailView,
  },
  {
    path: '/team-ties/:id/print',
    name: 'team-ties-print',
    component: TeamTiePrintView,
    meta: { print: true },
  },
  {
    path: '/games/:id',
    name: 'games-detail',
    component: GameDetailView,
  },
  {
    path: '/rankings',
    name: 'rankings.index',
    component: RankingListView,
  },
  {
    path: '/rating-systems',
    name: 'rating-systems.index',
    component: RatingSystemListView,
    meta: { permission: 'ratings.manage' },
  },
  {
    path: '/rating-systems/:id/versions',
    name: 'rating-systems.versions',
    component: RatingRuleVersionListView,
    meta: { permission: 'ratings.manage' },
  },
  {
    path: '/rating-systems/:id/versions/:versionId',
    name: 'rating-systems.versions.edit',
    component: RatingRuleVersionFormView,
    meta: { permission: 'ratings.manage' },
  },
  {
    path: '/rankings/:id',
    name: 'rankings.show',
    component: RankingDetailView,
  },
  {
    path: '/rankings/:id/rules',
    name: 'rankings.rules',
    component: RankingRulesView,
    meta: { permission: 'rankings.manage' },
  },
  {
    path: '/rankings/:id/players/:playerId',
    name: 'rankings.player',
    component: RankingPlayerHistoryView,
  },
  {
    path: '/players',
    name: 'players',
    component: PlayerListView,
  },
  {
    path: '/players/create',
    name: 'players-create',
    component: PlayerCreateView,
    meta: { permission: 'players.manage' },
  },
  {
    path: '/players/:id/edit',
    name: 'players-edit',
    component: PlayerEditView,
    meta: { permission: 'players.manage' },
  },
  {
    path: '/audit-logs',
    name: 'audit-logs',
    component: () => import('../audit/views/AuditLogListView.vue'),
    meta: {
      requiresAuth: true,
      permission: 'audit.view',
    },
  },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

export default router
