import axios from 'axios'

import { readViteEnv, resolveApiBaseUrl } from '../config/e2eIsolation'

/**
 * Prefer VITE_API_URL when set. Otherwise use the same hostname as the page
 * (localhost on the PC, LAN IP on a phone) so both work without env changes.
 * En modo e2e la guarda corre antes de este fallback: una config incorrecta
 * no deja armada la URL de :8080.
 */
function resolveBaseUrl() {
  return resolveApiBaseUrl({
    mode: import.meta.env.MODE,
    env: readViteEnv(import.meta.env),
    location: typeof window === 'undefined' ? null : window.location,
    fallback() {
      if (typeof window !== 'undefined' && window.location?.hostname) {
        return `http://${window.location.hostname}:8080/api/v1`
      }

      return 'http://localhost:8080/api/v1'
    },
  })
}

export function resolveHttpBaseUrl() {
  return resolveBaseUrl()
}

const httpClient = axios.create({
  baseURL: resolveBaseUrl(),
  timeout: 10000,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
})

export default httpClient
