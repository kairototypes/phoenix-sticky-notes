import assert from 'node:assert/strict'
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { licenseBanner, verifyAssetNotices } from './license-notice.mjs'
import {
  auditNoSuppressions,
  auditSensitivePolicy,
  verifyEslintGuardrails,
  verifyReleaseMetadata,
  verifyProject
} from './preflight-checks.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))

function policyFixture() {
  const path = mkdtempSync(join(tmpdir(), 'phoenix-preflight-'))
  mkdirSync(join(path, 'src'))
  cpSync(join(root, 'src', 'main.ts'), join(path, 'src', 'main.ts'))
  cpSync(join(root, 'src', 'rescue.ts'), join(path, 'src', 'rescue.ts'))
  cpSync(join(root, 'src', 'desktop.ts'), join(path, 'src', 'desktop.ts'))
  cpSync(join(root, 'src', 'draft-storage.ts'), join(path, 'src', 'draft-storage.ts'))
  return path
}

function projectFixture() {
  const path = mkdtempSync(join(tmpdir(), 'phoenix-preflight-project-'))
  for (const name of [
    'package.json',
    'package-lock.json',
    'eslint.config.mjs',
    'manifest.json',
    'versions.json',
    'LICENSE',
    'README.md',
    'PREFLIGHT.md'
  ]) cpSync(join(root, name), join(path, name))
  if (existsSync(join(root, 'AGENTS.md'))) {
    for (const name of ['AGENTS.md', 'SPEC.md', 'TASKS.md', 'PROGRESS.md', 'DECISIONS.md']) {
      cpSync(join(root, name), join(path, name))
    }
  } else {
    cpSync(join(root, 'README.ja.md'), join(path, 'README.ja.md'))
  }
  cpSync(join(root, 'src'), join(path, 'src'), {recursive:true})
  cpSync(join(root, 'tests'), join(path, 'tests'), {recursive:true})
  return path
}

test('current shipped source matches the approved sensitive API baseline', () => {
  assert.equal(auditSensitivePolicy(root).length, 5)
})

test('a new network API blocks preflight', () => {
  const path = policyFixture()
  try {
    writeFileSync(join(path, 'src', 'network.ts'), 'await fetch("https://example.invalid")\n')
    assert.throws(() => auditSensitivePolicy(path), /network-api is forbidden/)
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('an undisclosed localStorage usage blocks preflight', () => {
  const path = policyFixture()
  try {
    appendFileSync(join(path, 'src', 'main.ts'), '\nwindow.localStorage.getItem("new")\n')
    assert.throws(() => auditSensitivePolicy(path), /draft-local-storage disclosure drift/)
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('ESLint suppression comments block preflight', () => {
  const path = policyFixture()
  try {
    writeFileSync(join(path, 'src', 'suppressed.ts'), '// eslint-disable-next-line obsidianmd/no-sample-code\n')
    assert.throws(() => auditNoSuppressions(path), /ESLint suppression/)
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('current release metadata and ESLint guardrails pass', () => {
  assert.doesNotThrow(() => verifyReleaseMetadata(root))
  assert.ok(verifyEslintGuardrails(root) > 0)
})

test('pre-build project guards pass without main.js or dist', () => {
  const path = projectFixture()
  try {
    const result = verifyProject(path)
    assert.equal(result.metadata.version, JSON.parse(readFileSync(join(path, 'manifest.json'), 'utf8')).version)
    assert.equal(result.distributables, undefined)
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('completed human checklist remains valid metadata', () => {
  const path = projectFixture()
  try {
    const checklistPath = join(path, 'PREFLIGHT.md')
    writeFileSync(
      checklistPath,
      readFileSync(checklistPath, 'utf8').replace(/- \[ \]/g, '- [x]')
    )
    assert.doesNotThrow(() => verifyReleaseMetadata(path))
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('warning-permissive lint configuration blocks preflight', () => {
  const path = mkdtempSync(join(tmpdir(), 'phoenix-preflight-lint-'))
  try {
    for (const name of ['package.json', 'package-lock.json', 'eslint.config.mjs', 'manifest.json', 'versions.json']) {
      cpSync(join(root, name), join(path, name))
    }
    mkdirSync(join(path, 'src'))
    mkdirSync(join(path, 'tests'))
    const packagePath = join(path, 'package.json')
    const packageJson = JSON.parse(readFileSync(packagePath, 'utf8'))
    packageJson.scripts.lint = 'eslint .'
    writeFileSync(packagePath, JSON.stringify(packageJson, null, 2))
    assert.throws(() => verifyEslintGuardrails(path), /fail on warnings/)
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})

test('both standalone release files must start with the full repository license', () => {
  const path = mkdtempSync(join(tmpdir(), 'phoenix-license-'))
  try {
    cpSync(join(root, 'LICENSE'), join(path, 'LICENSE'))
    const banner = licenseBanner(path)
    for (const name of ['main.js', 'styles.css']) writeFileSync(join(path, name), banner + '\n')
    assert.doesNotThrow(() => verifyAssetNotices(path))
    for (const name of ['main.js', 'styles.css']) {
      writeFileSync(join(path, name), banner.replace('WITHOUT WARRANTY', '') + '\n')
      assert.throws(() => verifyAssetNotices(path), /Missing or changed license notice/)
      writeFileSync(join(path, name), banner + '\n')
    }
  } finally {
    rmSync(path, {recursive:true, force:true})
  }
})
