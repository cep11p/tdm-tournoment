export function isPublicRoute(route) {
  return route?.meta?.public === true && route?.meta?.requiresAuth === false
}

export function browserHrefForAuth(currentHref, fullPath) {
  const current = new URL(currentHref)
  const target = new URL(fullPath, current.origin)

  if (target.origin !== current.origin) {
    return null
  }

  const same =
    current.pathname === target.pathname &&
    current.search === target.search &&
    current.hash === target.hash

  if (same) {
    return null
  }

  return `${target.origin}${target.pathname}${target.search}${target.hash}`
}
