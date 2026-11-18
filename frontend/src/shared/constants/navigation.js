export const NAV_LABEL_DASHBOARD = 'Inicio'
export const NAV_LABEL_TOURNAMENTS = 'Torneos'
export const NAV_LABEL_RANKINGS = 'Rankings'
export const NAV_LABEL_RATING_SYSTEMS = 'Sistemas de rating'
export const NAV_LABEL_PLAYERS = 'Jugadores'
export const NAV_LABEL_AUDIT = 'Auditoría'

export const APP_BRAND_TITLE = 'Torneos TDM'
export const APP_HEADER_TITLE = 'Gestión de torneos'

export const THEME_LABEL_DARK = 'Oscuro'
export const THEME_LABEL_LIGHT = 'Claro'

export const BREADCRUMB_TOURNAMENTS = 'Torneos'
export const BREADCRUMB_RANKINGS = 'Rankings'
export const BREADCRUMB_RATING_SYSTEMS = 'Sistemas de rating'
export const BREADCRUMB_BRACKET = 'Llave eliminatoria'
export const BREADCRUMB_TABLE_ALLOCATION = 'Mesas en juego'

export const NAVIGATION_LINKS = [
  { name: NAV_LABEL_DASHBOARD, to: '/' },
  { name: NAV_LABEL_TOURNAMENTS, to: '/tournaments', permission: 'tournaments.view' },
  { name: NAV_LABEL_RANKINGS, to: '/rankings' },
  { name: NAV_LABEL_RATING_SYSTEMS, to: '/rating-systems', permission: 'ratings.manage' },
  { name: NAV_LABEL_PLAYERS, to: '/players', permission: 'players.view' },
  { name: NAV_LABEL_AUDIT, to: '/audit-logs', permission: 'audit.view' },
]
