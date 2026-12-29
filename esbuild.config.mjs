import { context } from 'esbuild'
const watch = process.argv.includes('--watch')
const build = await context({
  entryPoints: ['src/main.ts'], bundle: true, platform: 'node', format: 'cjs',
  external: ['obsidian', 'electron'], target: 'es2022', outfile: 'main.js',
  sourcemap: watch ? 'inline' : false, minify: !watch, logLevel: 'info'
})
if (watch) await build.watch()
else {
  try { await build.rebuild() } finally { await build.dispose() }
}
