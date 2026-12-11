function required(name) {
  const value = process.env[name]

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
