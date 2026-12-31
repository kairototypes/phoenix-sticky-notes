import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { verifyProject, verifyDistributables, sha256File } from './preflight-checks.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const npmCli = process.env.npm_execpath
const started = Date.now()
const steps = []

function run(label, args, extraEnv = {}) {
  const at = Date.now()
  console.log(`\n[preflight] ${label}`)
  const env = {...process.env, ...extraEnv}
  const result = npmCli
    ? spawnSync(process.execPath, [npmCli, ...args], {cwd:root, env, stdio:'inherit'})
    : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
      cwd:root, env, stdio:'inherit', shell:process.platform === 'win32'
    })
  const status = result.status ?? 1
  steps.push({label, status, durationMs:Date.now() - at})
  if (status !== 0) {
    const detail = result.error ? `: ${result.error.message}` : ''
    throw Error(`${label} failed with status ${status}${detail}`)
  }
}

function writeReport(result) {
  const dir = join(root, 'artifacts', 'reports')
  mkdirSync(dir, {recursive:true})
  const id = `preflight-${new Date().toISOString().replace(/[:.]/g, '-')}`
  const path = join(dir, `${id}.json`)
  writeFileSync(path, JSON.stringify({...result, createdAt:new Date().toISOString()}, null, 2))
  console.log(`\n[preflight] report: ${path}`)
}

try {
  const initial = verifyProject(root)
  run('preflight self-tests', ['run', 'test:preflight'])
  run('type/lint/build/unit/e2e', ['run', 'test:all'])
  const firstBuild = sha256File(join(root, 'main.js'))
  run('deterministic rebuild', ['run', 'build'])
  const secondBuild = sha256File(join(root, 'main.js'))
  if (firstBuild !== secondBuild) throw Error('production build is not byte-reproducible across consecutive runs')
  run('legacy settings e2e', ['run', 'test:legacy'], {
    OBSIDIAN_VERSION:'1.12.7',
    OBSIDIAN_INSTALLER:'1.12.7'
  })
  run('desktop-host mobile emulation (not physical devices)', ['run', 'test:mobile:emulation'])
  const final = verifyProject(root)
  const finalBuild = sha256File(join(root, 'main.js'))
  if (finalBuild !== firstBuild) throw Error('final main.js differs from the first production build')
  const hashes = verifyDistributables(root)
  const durationMs = Date.now() - started
  writeReport({
    status:'passed',
    ...initial.metadata,
    checks:{
      policy:initial.policy,
      lintedFiles:initial.lintedFiles,
      scannerRules:11,
      reproducibleMainSha256:firstBuild,
      humanChecklist:'PREFLIGHT.md (not automatically approved)',
      physicalMobile:'not verified by this preflight; release blocked under MOB-060D'
    },
    distributables:hashes,
    finalDistributables:hashes,
    steps,
    durationMs
  })
  console.log(`[preflight] passed (${durationMs}ms); planned tag: ${final.metadata.plannedTag}`)
} catch (error) {
  const message = error instanceof Error ? error.message : String(error)
  writeReport({status:'blocked', message, steps, durationMs:Date.now() - started})
  console.error(`\n[preflight] BLOCKED: ${message}`)
  process.exitCode = 1
}
