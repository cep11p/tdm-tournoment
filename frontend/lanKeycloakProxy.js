/**
 * Proxy de Keycloak solo para el servidor de desarrollo HTTP.
 * Reescribe el origen público y, únicamente cuando el host es una IP
 * privada de LAN, quita Secure y cambia SameSite=None a Lax para que
 * las cookies de Keycloak funcionen en HTTP local.
 *
 * Limitaciones: el tráfico LAN viaja en HTTP sin TLS; las cookies
 * reescritas dejan de exigir Secure; SameSite=Lax no cubre el mismo
 * modelo que SameSite=None. No usar este proxy en producción.
 */

import { isPrivateLanHostname } from './src/config/keycloakUrl.js'

const KEYCLOAK_PUBLIC_ORIGIN = 'http://localhost:8180'

export function rewriteKeycloakText(text, origin) {
  return String(text).replaceAll(KEYCLOAK_PUBLIC_ORIGIN, origin)
}

export function rewriteKeycloakCookies(value) {
  const cookies = Array.isArray(value) ? value : value ? [value] : []

  return cookies.map((cookie) =>
    String(cookie)
      .replace(/;\s*Secure/gi, '')
      .replace(/SameSite=None/gi, 'SameSite=Lax'),
  )
}

export function hostnameFromHostHeader(hostHeader) {
  const host = String(hostHeader || '')

  if (host.startsWith('[')) {
    return host.slice(1, host.indexOf(']'))
  }

  return host.split(':')[0]
}

export function shouldRewriteLanCookies(hostHeader) {
  return isPrivateLanHostname(hostnameFromHostHeader(hostHeader))
}

export function createLanKeycloakProxy(target = process.env.KEYCLOAK_PROXY_TARGET || 'http://keycloak:8080') {
  return {
    target,
    changeOrigin: true,
    selfHandleResponse: true,
    configure(proxy) {
      proxy.on('proxyReq', (proxyReq) => {
        proxyReq.setHeader('Accept-Encoding', 'identity')
      })

      proxy.on('proxyRes', (proxyRes, req, res) => {
        const chunks = []

        proxyRes.on('data', (chunk) => {
          chunks.push(chunk)
        })

        proxyRes.on('end', () => {
          const origin = `http://${req.headers.host}`
          const headers = { ...proxyRes.headers }
          const type = String(headers['content-type'] || '')
          let body = Buffer.concat(chunks)
          const lanHttp = shouldRewriteLanCookies(req.headers.host)

          if (lanHttp && (/json|html|javascript|text|xml/i.test(type) || body.includes(KEYCLOAK_PUBLIC_ORIGIN))) {
            body = Buffer.from(rewriteKeycloakText(body.toString('utf8'), origin))
          }

          if (lanHttp && headers.location) {
            headers.location = rewriteKeycloakText(headers.location, origin)
          }

          if (lanHttp && headers['set-cookie']) {
            headers['set-cookie'] = rewriteKeycloakCookies(headers['set-cookie'])
          }

          delete headers['content-length']
          delete headers['content-encoding']
          delete headers['transfer-encoding']

          res.writeHead(proxyRes.statusCode || 502, headers)
          res.end(body)
        })
      })
    },
  }
}
