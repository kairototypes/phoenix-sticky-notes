import { resolve } from 'node:path'
import { writeFileSync } from 'node:fs'
import { browser } from '@wdio/globals'
import 'wdio-obsidian-service'
const run = process.env.RUN_ID
const results: object[] = []
let failed = 0
export const config: WebdriverIO.Config = {
  runner:'local', framework:'mocha', maxInstances:1, logLevel:'warn',
  specs:['./tests/e2e/'+process.env.MODE+'.ts'],
  capabilities:[{ browserName:'obsidian', browserVersion:process.env.OBSIDIAN_VERSION || '1.15.1',
    'wdio:obsidianOptions':{installerVersion:process.env.OBSIDIAN_INSTALLER || '1.15.1',
      plugins:process.env.MODE==='mobile-emulation'?[process.env.MOB_PLUGIN!]:['.'], vault:'tests/fixtures/vault', copy:true} }],
  services:['obsidian'], reporters:['spec'], cacheDir:resolve('.obsidian-cache'),
  mochaOpts:{ui:'bdd', timeout:process.env.MODE === 'manual' ? 0 : 120000},
  waitforTimeout:15000,
  afterTest: async (test, _context, {error,passed,duration}) => {
    const screenshot = 'artifacts/screenshots/'+run+'-'+results.length+'.png'
    if (!passed) {
      failed++
      await browser.saveScreenshot(screenshot).catch(console.error)
    }
    const reason: unknown = error
    const failure = reason instanceof Error ? reason : undefined
    results.push({title:test.title,passed,duration,time:new Date(),message:failure?.message,
      stack:failure?.stack,screenshot:passed ? undefined : screenshot})
    writeFileSync('artifacts/reports/'+run+'.json',JSON.stringify({
      version:browser.getObsidianVersion(),environment:process.env.MODE==='mobile-emulation'?'desktop-mobile-emulation':'desktop',passed:results.length-failed,failed,results
    },null,2))
  }
}

