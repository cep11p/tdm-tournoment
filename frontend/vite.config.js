import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

import { assertE2eProcessEnv } from './src/config/e2eIsolation.js'

const e2eEnvDir = fileURLToPath(new URL('./e2e/env', import.meta.url))

export default defineConfig(({ mode }) => {
  const e2e = mode === 'e2e'

  if (e2e) {
    assertE2eProcessEnv(loadEnv(mode, e2eEnvDir, 'VITE_'))
  }

  return {
    plugins: [vue(), tailwindcss()],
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
