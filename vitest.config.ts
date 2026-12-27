/** Test configuration for Host and pure Client logic. */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    environment: 'node',
    restoreMocks: true,
  },
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'react',
  },
})
