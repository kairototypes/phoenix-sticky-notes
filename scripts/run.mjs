import { spawn, execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, appendFileSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs'
import { resolve } from 'node:path'
const mode = process.argv[2]
const run = mode + '-' + Date.now()
for (const dir of ['logs','screenshots','reports']) mkdirSync('artifacts/' + dir, {recursive:true})
const temp = mkdtempSync(resolve('artifacts', 'plugin-test-'))
const log = 'artifacts/logs/' + run + '.log'
let mobilePlugin
if(mode==='mobile-emulation'){
  mobilePlugin=resolve(temp,'mobile-plugin')
  mkdirSync(mobilePlugin)
  const manifest=JSON.parse(readFileSync('manifest.json','utf8'))
  if(manifest.id!=='phoenix-sticky-notes')throw Error('Unexpected trial plugin')
  writeFileSync(resolve(mobilePlugin,'manifest.json'),JSON.stringify({...manifest,isDesktopOnly:false}))
  for(const f of ['main.js','styles.css'])copyFileSync(f,resolve(mobilePlugin,f))
}
const child = spawn(process.execPath, ['node_modules/@wdio/cli/bin/wdio.js','run','wdio.conf.ts', ...process.argv.slice(3)], {
  env: {...process.env, TEMP:temp, TMP:temp, RUN_ID:run, MODE:mode, ...(mobilePlugin?{MOB_PLUGIN:mobilePlugin}:{})},
  stdio:['inherit','pipe','pipe']
})
for (const stream of [child.stdout,child.stderr]) stream.on('data', data => {
  process.stdout.write(data)
  appendFileSync(log,data)
})
process.on('SIGINT', () => child.kill())
const status = await new Promise(done => child.on('close', done))
const check = `
$owned = Get-CimInstance Win32_Process -Filter "Name='Obsidian.exe' OR Name='chromedriver.exe'" -ErrorAction Stop |
  Where-Object { $_.CommandLine -like "*$env:RUN_TEMP*" }
foreach ($item in $owned) {
  Stop-Process -Id $item.ProcessId -Force -ErrorAction Stop
}
$owned | ForEach-Object { $_.ProcessId }`
const residual = execFileSync('powershell.exe',['-NoProfile','-Command',check],
  {env:{...process.env,RUN_TEMP:temp},windowsHide:true}).toString().trim()
rmSync(temp,{recursive:true,force:true,maxRetries:10,retryDelay:300})
writeFileSync('artifacts/reports/'+run+'-exit.json',JSON.stringify({status,residual,ended:new Date()}))
process.exitCode = residual ? 1 : status ?? 1
