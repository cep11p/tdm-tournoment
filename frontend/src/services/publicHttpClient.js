import axios from 'axios'

import { resolveHttpBaseUrl } from './httpClient'

const publicHttpClient = axios.create({
  baseURL: resolveHttpBaseUrl(),
  timeout: 10000,
  headers: {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  },
})

publicHttpClient.interceptors.request.use((config) => {
  if (config.headers) {
    delete config.headers.Authorization
    delete config.headers.authorization
  }

  return config
})

export default publicHttpClient
