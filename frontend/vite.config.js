import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

import { createLanKeycloakProxy } from './lanKeycloakProxy.js'
import { assertE2eProcessEnv } from './src/config/e2eIsolation.js'

const e2eEnvDir = fileURLToPath(new URL('./e2e/env', import.meta.url))

export default defineConfig(({ mode, command }) => {
  const e2e = mode === 'e2e'
  const lanProxy = command === 'serve' && mode === 'development'

  if (e2e) {
    assertE2eProcessEnv(loadEnv(mode, e2eEnvDir, 'VITE_'))
  }

  return {
    plugins: [vue(), tailwindcss()],
    ...(lanProxy
      ? {
          server: {
            proxy: {
              '/realms': createLanKeycloakProxy(),
              '/resources': createLanKeycloakProxy(),
            },
          },
        }
      : {}),
    ...(e2e
      ? {
          envDir: e2eEnvDir,
          cacheDir: '/tmp/tdm-vite-e2e',
          server: {
            host: true,
            port: 5174,
            strictPort: true,
          },
        }
      : {}),
  }
})
