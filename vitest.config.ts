import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      { plugins: [vue()], test: { name: 'admin', include: ['tests/admin/**/*.test.ts'], environment: 'happy-dom' } },
      { test: { name: 'integration', include: ['tests/integration/**/*.test.ts'], globalSetup: 'tests/integration/postgres.ts', testTimeout: 20_000, hookTimeout: 60_000 } },
    ],
  },
})
