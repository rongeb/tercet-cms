import { resolve } from 'node:path'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

// Same origin and same CSP as in production: there is no Vite server, only a build.
export default defineConfig({
  root: import.meta.dirname,
  base: '/admin-assets/',
  publicDir: false,
  plugins: [vue()],
  define: { __VUE_OPTIONS_API__: false, __VUE_I18N_LEGACY_API__: false, __INTLIFY_PROD_DEVTOOLS__: false },
  build: {
    outDir: resolve(import.meta.dirname, '../dist-admin'), emptyOutDir: true, assetsDir: 'files', assetsInlineLimit: 0,
    // The editor, loaded only by the screens that use it, exceeds the default warning threshold.
    chunkSizeWarningLimit: 1200, modulePreload: { polyfill: false },
  },
})
