const DEV_ORIGIN = /^https?:\/\/(?:localhost|127\.0\.0\.1):(?:8080|5173)(?:\/|$)/

/** `/realms/tdm` sin el sufijo `-e2e`. */
const DEV_REALM = /\/realms\/tdm(?!-e2e)(?=\/|\?|#|$)/

export function forbiddenTarget(url) {
  return DEV_ORIGIN.test(url) || DEV_REALM.test(url)
}
