import { context } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { licenseBanner } from './scripts/license-notice.mjs'
const watch = process.argv.includes('--watch')
const build = await context({
  banner: {js:licenseBanner(fileURLToPath(new URL('.', import.meta.url)))},
  entryPoints: ['src/main.ts'], bundle: true, platform: 'browser', format: 'cjs',
  external: ['obsidian', 'electron'], target: 'es2020', metafile:true, outfile: 'main.js',
  sourcemap: watch ? 'inline' : false, minify: !watch, logLevel: 'info'
})
if (watch) await build.watch()
else {
  try {
    const result=await build.rebuild()
    const imports=Object.values(result.metafile.outputs).flatMap(output=>output.imports)
    if(imports.some(item=>item.path!=='obsidian'||!item.external))throw Error('Unexpected production module dependency')
  } finally { await build.dispose() }
}
