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
      // Ratchet floor after W3 (Host and shared modules at 100%); target 100 after W4.
      thresholds: {
        statements: 45,
        branches: 72,
        functions: 93,
        lines: 45,
      },
    },
  },
  esbuild: {
    jsx: 'automatic',
    jsxImportSource: 'react',
  },
})
