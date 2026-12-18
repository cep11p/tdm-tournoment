const PUBLIC_META = Object.freeze({ public: true, requiresAuth: false })

// El comodín cubre solo /p y queda último: las rutas específicas tienen más prioridad.
export function publicRoutes({ tournament, competition, unavailable }) {
  return [
    {
      path: '/p/:publicId',
      name: 'public-tournament',
      component: tournament,
      meta: { ...PUBLIC_META },
    },
    {
      path: '/p/:publicId/competitions/:competitionId',
      name: 'public-competition',
      component: competition,
      meta: { ...PUBLIC_META },
    },
    {
      path: '/p/:pathMatch(.*)*',
      name: 'public-unavailable',
      component: unavailable,
      meta: { ...PUBLIC_META },
    },
  ]
}
