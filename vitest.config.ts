import { defineConfig } from 'vitest/config'
export default defineConfig({ test: {
  include: ['tests/unit/**/*.test.ts'], setupFiles:['tests/unit/setup.ts'],
  reporters: ['default','json'],
  outputFile: 'artifacts/reports/unit.json',
  coverage: { provider: 'v8', reportsDirectory: 'artifacts/reports/coverage',
    include: ['src/**/*.ts'], reporter: ['text','html','json'] }
} })
