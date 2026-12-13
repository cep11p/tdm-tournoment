export const APPLICATION_ROLES = ['admin', 'organizer', 'scorekeeper', 'player']

const ROLE_ENV = {
  admin: ['E2E_ADMIN_USERNAME', 'E2E_ADMIN_PASSWORD'],
  organizer: ['E2E_ORGANIZER_USERNAME', 'E2E_ORGANIZER_PASSWORD'],
  scorekeeper: ['E2E_SCOREKEEPER_USERNAME', 'E2E_SCOREKEEPER_PASSWORD'],
  player: ['E2E_PLAYER_USERNAME', 'E2E_PLAYER_PASSWORD'],
}

function required(name, env = process.env) {
  const value = env[name]

  if (!value) {
    throw new Error(`Falta ${name}. Completá e2e-isolated/.env.e2e (ver e2e-isolated/.env.e2e.example).`)
  }

  return value
}

export function organizerCredentials() {
  return {
    username: required('E2E_ORGANIZER_USERNAME'),
    password: required('E2E_ORGANIZER_PASSWORD'),
  }
}

export function credentialsFor(role, env = process.env) {
  const names = ROLE_ENV[role]

  if (!names) {
    throw new Error(`Rol E2E desconocido: ${role ?? '-'}.`)
  }

  return {
    username: required(names[0], env),
    password: required(names[1], env),
  }
}

export function assertCredentialsForRoles(roles, env = process.env) {
  if (!Array.isArray(roles) || roles.length === 0) {
    throw new Error('Hay que indicar los roles cuyas credenciales se van a usar.')
  }

  for (const role of roles) {
    credentialsFor(role, env)
  }
}
