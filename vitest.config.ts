/** Test configuration for Host and pure Client logic. */
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts', 'tests/**/*.spec.tsx'],
    environment: 'node',
    restoreMocks: true,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      reporter: ['text', 'json-summary'],
      // Ratchet floor from the 2026-12-27 baseline; the public-release target is 100.
      thresholds: {
        statements: 40,
        branches: 72,
        functions: 86,
        lines: 40,
      },
    },
  },
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'react',
  },
})
