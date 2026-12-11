import { forbiddenTarget } from './targets.js'

/**
 * Cubre todas las páginas del contexto. Una petición al stack de desarrollo
 * se aborta y queda registrada.
 */
export async function installTrafficGuard(context) {
  const blocked = []

  await context.route('**/*', async (route) => {
    const url = route.request().url()

    if (forbiddenTarget(url)) {
      blocked.push(`${route.request().method()} ${url}`)
      await route.abort()
      return
    }

    await route.continue()
  })

  return {
    blocked,
    assertClean() {
      if (blocked.length > 0) {
        throw new Error(`Petición al entorno de desarrollo:\n${blocked.join('\n')}`)
      }
    },
  }
}
