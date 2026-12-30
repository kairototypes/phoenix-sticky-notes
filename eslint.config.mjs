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
  },
  {
    files: ['src/**/*.{ts,tsx,js,mjs,cjs}'],
    rules: {
      'obsidianmd/settings-tab/no-manual-html-headings': 'error',
      'obsidianmd/settings-tab/no-problematic-settings-headings': 'error',
      'obsidianmd/sample-names': 'error',
      'obsidianmd/no-sample-code': 'error',
      'obsidianmd/platform': 'error',
      'obsidianmd/no-plugin-as-component': 'error',
      'obsidianmd/detach-leaves': 'error',
      'obsidianmd/no-static-styles-assignment': 'error',
      'obsidianmd/no-view-references-in-plugin': 'error',
      'obsidianmd/no-unsupported-api': 'error',
      'obsidianmd/prefer-create-el': 'error'
    }
  }
])
