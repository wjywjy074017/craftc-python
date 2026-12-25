/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import electron from 'vite-plugin-electron/simple'

const productId = (() => {
  const raw = String(process.env.CRAFTC_PRODUCT ?? '').trim().toLowerCase()
  return ['c', 'cpp', 'java', 'python'].includes(raw) ? raw : 'full'
})()

const productsMeta = JSON.parse(
  readFileSync(new URL('./products.json', import.meta.url), 'utf8'),
) as Record<string, { productName?: string }>

function resolveProductName(id: string): string {
  if (id === 'full') return 'CraftC Pro'
  const name = productsMeta[id]?.productName
  return typeof name === 'string' && name.trim() ? name.trim() : 'CraftC Pro'
}

const productName = resolveProductName(productId)

/**
 * BUG-06：index.html 里静态写死 <title>CraftC Pro</title>，专属版/手绘版在 React 挂载前
 * 首帧窗口标题错误。构建期按 CRAFTC_PRODUCT 注入产品名，首帧即正确。
 */
function productTitlePlugin(name: string): Plugin {
  return {
    name: 'craftc-product-title',
    transformIndexHtml(html) {
      return html.replace(
        /<title>[^<]*<\/title>/iu,
        `<title>${name.replaceAll('<', '&lt;')}</title>`,
      )
    },
  }
}

export default defineConfig({
  define: {
    __CRAFTC_PRODUCT__: JSON.stringify(productId),
  },
  plugins: [
    productTitlePlugin(productName),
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
  test: {
    // 只跑 tests/ 下的用例；.tmp/publish 里是历史发布快照的旧副本，不应参与验证。
    include: ['tests/**/*.test.ts'],
    exclude: ['node_modules/**', '.tmp/**', 'dist/**', 'dist-electron/**', 'release/**'],
  },
})
