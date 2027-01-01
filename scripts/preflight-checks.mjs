import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { verifyAssetNotices } from './license-notice.mjs'

export const REQUIRED_SCANNER_RULES = [
  'obsidianmd/settings-tab/no-manual-html-headings',
  'obsidianmd/settings-tab/no-problematic-settings-headings',
  'obsidianmd/sample-names',
  'obsidianmd/no-sample-code',
  'obsidianmd/platform',
  'obsidianmd/no-plugin-as-component',
  'obsidianmd/detach-leaves',
  'obsidianmd/no-static-styles-assignment',
  'obsidianmd/no-view-references-in-plugin',
  'obsidianmd/no-unsupported-api',
  'obsidianmd/prefer-create-el'
]

const EXPECTED_IGNORES = [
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
]

const POLICY_RULES = [
  ['network-api', /\bfetch\s*\(|\brequestUrl\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b/g],
  ['network-module', /(?:from\s+|require\s*\(\s*)['"](?:node:)?(?:child_process|http|https|net|tls)['"]/g],
  ['unsafe-execution', /\beval\s*\(|new\s+Function\s*\(|\b(?:innerHTML|outerHTML|insertAdjacentHTML)\b|\bdocument\.write\s*\(/g],
  ['process-or-shell', /\b(?:openExternal|webContents|BrowserWindow|execFile|spawn|fork)\b/g],
  ['telemetry', /\b(?:telemetry|analytics|sentry|posthog|amplitude|mixpanel|hotjar|trackEvent)\b/gi]
]

const APPROVED_POLICY = [
  {
    id: 'draft-local-storage',
    pattern: /\blocalStorage\b/g,
    files: {'src/main.ts': 1}
  },
  {
    id: 'vault-draft-storage-api',
    pattern: /\b(?:loadLocalStorage|saveLocalStorage)\b/g,
    files: {'src/draft-storage.ts': 6}
  },
  {
    id: 'web-clipboard-write',
    pattern: /\bnavigator\.clipboard\.writeText\s*\(/g,
    files: {'src/rescue.ts': 1}
  },
  {
    id: 'electron-clipboard-fallback',
    pattern: /\bdesktop\.require\s*\(\s*['"]electron['"]\s*\)\.clipboard\.writeText\s*\(/g,
    files: {'src/desktop.ts': 1}
  },
  {
    id: 'electron-api-fallback',
    pattern: /\.require\s*\(\s*['"]electron['"]\s*\)/g,
    files: {'src/desktop.ts': 1}
  }
]

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function posixPath(root, path) {
  return relative(root, path).split(sep).join('/')
}

function listFiles(path, extensions) {
  if (!existsSync(path)) return []
  const found = []
  const entries = readdirSync(path, {withFileTypes:true})
  for (const entry of entries) {
    const child = join(path, entry.name)
    if (entry.isDirectory()) found.push(...listFiles(child, extensions))
    else if (extensions.some(extension => entry.name.endsWith(extension))) found.push(child)
  }
  return found
}

function findings(root, pattern) {
  const matches = {}
  for (const file of listFiles(join(root, 'src'), ['.ts', '.tsx', '.js', '.mjs', '.cjs'])) {
    const content = readFileSync(file, 'utf8')
    const count = [...content.matchAll(pattern)].length
    if (count) matches[posixPath(root, file)] = count
  }
  return matches
}

function sameMap(actual, expected) {
  const keys = [...new Set([...Object.keys(actual), ...Object.keys(expected)])].sort()
  return keys.every(key => actual[key] === expected[key])
}

function describeMap(value) {
  const keys = Object.keys(value).sort()
  return keys.length ? keys.map(key => `${key}:${value[key]}`).join(', ') : 'none'
}

export function auditSensitivePolicy(root) {
  const errors = []
  const approved = []
  for (const [id, pattern] of POLICY_RULES) {
    const matches = findings(root, pattern)
    if (Object.keys(matches).length) errors.push(`${id} is forbidden in shipped source: ${describeMap(matches)}`)
  }
  for (const rule of APPROVED_POLICY) {
    const actual = findings(root, rule.pattern)
    if (!sameMap(actual, rule.files)) {
      errors.push(`${rule.id} disclosure drift: expected ${describeMap(rule.files)}; found ${describeMap(actual)}`)
    }
    approved.push({id:rule.id, ...actual})
  }
  if (errors.length) throw Error(errors.join('\n'))
  return approved
}

export function auditNoSuppressions(root) {
  const errors = []
  const targets = [join(root, 'src'), join(root, 'tests')]
  const files = targets.flatMap(path => listFiles(path, ['.ts', '.tsx', '.js', '.mjs', '.cjs']))
  files.push(join(root, 'eslint.config.mjs'))
  for (const file of files.filter(existsSync)) {
    const content = readFileSync(file, 'utf8')
    if (/eslint-disable(?:-next-line|-line)?/.test(content)) errors.push(`${posixPath(root, file)} contains an ESLint suppression`)
  }
  if (errors.length) throw Error(errors.join('\n'))
  return files.length
}

function readPackage(root) {
  const packageJson = readJson(join(root, 'package.json'))
  const lock = readJson(join(root, 'package-lock.json'))
  const manifest = readJson(join(root, 'manifest.json'))
  const versions = readJson(join(root, 'versions.json'))
  return {packageJson, lock, manifest, versions}
}

export function verifyEslintGuardrails(root) {
  const {packageJson, lock} = readPackage(root)
  const config = readFileSync(join(root, 'eslint.config.mjs'), 'utf8')
  if (!config.includes('...obsidianmd.configs.recommended')) throw Error('eslint.config.mjs must retain obsidianmd recommended')
  if (packageJson.devDependencies?.['eslint-plugin-obsidianmd'] !== '^0.6.0') {
    throw Error('eslint-plugin-obsidianmd must remain at the supported 0.6.x declaration')
  }
  if (lock.packages?.['node_modules/eslint-plugin-obsidianmd']?.version !== '0.6.0') {
    throw Error('package-lock.json must resolve eslint-plugin-obsidianmd 0.6.0')
  }
  if (packageJson.scripts?.lint !== 'eslint . --max-warnings 0') throw Error('lint must fail on warnings')
  for (const rule of REQUIRED_SCANNER_RULES) {
    const escaped = rule.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    if (!new RegExp(`['"]${escaped}['"]\\s*:\\s*['"]error['"]`).test(config)) {
      throw Error(`${rule} must be error in the scanner layer`)
    }
  }
  const ignoredBlock = config.match(/globalIgnores\(\[([\s\S]*?)\]\)/)?.[1]
  const ignored = ignoredBlock ? [...ignoredBlock.matchAll(/['"]([^'"]+)['"]/g)].map(match => match[1]) : []
  if (JSON.stringify(ignored) !== JSON.stringify(EXPECTED_IGNORES)) {
    throw Error(`ESLint exclusions changed; expected ${EXPECTED_IGNORES.join(', ')}, found ${ignored.join(', ')}`)
  }
  return auditNoSuppressions(root)
}

function readDocumentation(root) {
  return ['README.md', 'README.ja.md', 'PREFLIGHT.md']
    .filter(name => existsSync(join(root, name)))
    .map(name => readFileSync(join(root, name), 'utf8'))
    .join('\n')
}

export function verifyReleaseMetadata(root) {
  const required = ['package.json', 'package-lock.json', 'manifest.json', 'versions.json', 'LICENSE', 'README.md', 'PREFLIGHT.md']
  for (const name of required) {
    if (!existsSync(join(root, name))) throw Error(`required release file is missing: ${name}`)
  }
  const {packageJson, lock, manifest, versions} = readPackage(root)
  const version = packageJson.version
  if (packageJson.private !== true) throw Error('package.json must be private to prevent accidental npm publication')
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw Error(`invalid release version: ${version}`)
  if (lock.version !== version || lock.packages?.['']?.version !== version) throw Error('package-lock.json version mismatch')
  if (manifest.version !== version) throw Error('manifest.json version mismatch')
  if (versions[version] !== manifest.minAppVersion) throw Error('versions.json does not map the release to minAppVersion')
  if (packageJson.main !== 'main.js') throw Error('package main must be main.js')
  if (packageJson.scripts?.preflight !== 'node scripts/preflight.mjs') throw Error('npm run preflight is not wired')
  if (packageJson.scripts?.prepublishOnly !== 'npm run preflight') throw Error('prepublishOnly must run preflight')
  if (!/MIT License/.test(readFileSync(join(root, 'LICENSE'), 'utf8'))) throw Error('LICENSE must contain MIT License')

  const development = existsSync(join(root, 'AGENTS.md'))
  if (!development && !existsSync(join(root, 'README.ja.md'))) throw Error('public clone requires README.md and README.ja.md')
  if (development) {
    for (const name of ['SPEC.md', 'TASKS.md', 'PROGRESS.md', 'DECISIONS.md']) {
      if (!existsSync(join(root, name))) throw Error(`development management file is missing: ${name}`)
    }
  }

  const docs = readDocumentation(root)
  const readmes = ['README.md', 'README.ja.md']
    .filter(name => existsSync(join(root, name)))
    .map(name => readFileSync(join(root, name), 'utf8'))
    .join('\n')
  if (!readmes.includes(version)) throw Error(`README files must state the release version ${version}`)
  if (!/localStorage/.test(docs) || !/(?:clipboard|クリップボード)/i.test(docs)) {
    throw Error('README/PREFLIGHT must disclose localStorage and clipboard writes')
  }
  if (!/(?:plain text|平文)/i.test(docs)) throw Error('README/PREFLIGHT must disclose plaintext draft storage')
  for (const url of [
    'https://docs.obsidian.md/plugins/releasing/guidelines',
    'https://docs.obsidian.md/community-directory/developer-policies',
    'https://docs.obsidian.md/plugins/releasing/submit-plugin',
    'https://github.com/obsidianmd/eslint-plugin',
    'https://raw.githubusercontent.com/obsidianmd/eslint-plugin/master/docs/configuration.md'
  ]) {
    if (!readFileSync(join(root, 'PREFLIGHT.md'), 'utf8').includes(url)) throw Error(`PREFLIGHT.md is missing official reference: ${url}`)
  }
  const checklist = readFileSync(join(root, 'PREFLIGHT.md'), 'utf8')
  if (!/自動判定不可/.test(checklist) || (checklist.match(/^- \[[ xX]\]/gm) ?? []).length < 4) {
    throw Error('PREFLIGHT.md must distinguish a manual human checklist from automated checks')
  }
  return {version, minAppVersion:manifest.minAppVersion, plannedTag:version, mode:development ? 'development' : 'public-clone'}
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function verifyDistributables(root) {
  const files = ['main.js', 'manifest.json', 'styles.css']
  const hashes = {}
  for (const name of files) {
    const path = join(root, name)
    if (!existsSync(path) || statSync(path).size === 0) throw Error(`distribution file is missing or empty: ${name}`)
    hashes[name] = sha256File(path)
  }
  verifyAssetNotices(root)
  const dist = join(root, 'dist', 'phoenix-sticky-notes')
  if (existsSync(dist)) {
    for (const name of files) {
      const path = join(dist, name)
      if (!existsSync(path) || !statSync(path).size) throw Error(`dist copy is missing or empty: ${name}`)
      if (sha256File(path) !== hashes[name]) throw Error(`dist copy differs from root distribution: ${name}`)
    }
  }
  return hashes
}

export function verifyProject(root) {
  const metadata = verifyReleaseMetadata(root)
  const policy = auditSensitivePolicy(root)
  const lintedFiles = verifyEslintGuardrails(root)
  return {metadata, policy, lintedFiles}
}

export function projectRoot() {
  return resolve(fileURLToPath(new URL('..', import.meta.url)))
}
