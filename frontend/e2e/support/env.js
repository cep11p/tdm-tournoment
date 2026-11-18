/**
 * Configuración de las pruebas E2E tomada del entorno (ver
 * `e2e/.env.e2e.example`). Falla con un mensaje claro si falta algo.
 */
function required(name) {
  const value = process.env[name]

  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Definila o completá e2e/.env.e2e (ver e2e/.env.e2e.example).`)
  }

  return value
}

export function organizerCredentials() {
  return {
    username: required('E2E_ORGANIZER_USERNAME'),
    password: required('E2E_ORGANIZER_PASSWORD'),
  }
}

export function demoTournamentName() {
  return process.env.E2E_DEMO_TOURNAMENT || 'Torneo Demo TDM'
}
