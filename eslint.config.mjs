import { defineConfig, globalIgnores } from 'eslint/config'
import obsidianmd from 'eslint-plugin-obsidianmd'

export default defineConfig([
  globalIgnores([
    'node_modules',
    '.clean-*',
    '.obsidian-cache',
    '.rebuild',
    '.release-public',
    'artifacts',
    'dist',
    'main.js',
    'esbuild.config.mjs',
    'scripts'
  ]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['eslint.config.*']
        }
      }
    }
  }
])
