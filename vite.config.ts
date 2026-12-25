import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'

const productId = (() => {
  const raw = String(process.env.CRAFTC_PRODUCT ?? '').trim().toLowerCase()
  return ['c', 'cpp', 'java', 'python'].includes(raw) ? raw : 'full'
})()

export default defineConfig({
  define: {
    __CRAFTC_PRODUCT__: JSON.stringify(productId),
  },
  plugins: [
    react(),
    electron({
      main: {
        entry: 'electron/main.ts',
        vite: {
          define: {
            __CRAFTC_PRODUCT__: JSON.stringify(productId),
          },
          build: {
            rollupOptions: {
              external: ['node-pty'],
            },
          },
        },
      },
      preload: {
        input: 'electron/preload.ts',
      },
    }),
  ],
  build: {
    target: 'chrome136',
    sourcemap: false,
  },
})
