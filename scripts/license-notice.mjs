import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// Keep the production bundle self-contained when Obsidian downloads the three release assets.
export function licenseBanner(root) {
  const notice = readFileSync(resolve(root, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n').trimEnd()
  if (!notice.startsWith('MIT License\n') || notice.includes('*/')) throw Error('Invalid release license')
  return '/*!\n' + notice + '\n*/'
}

export function verifyAssetNotices(root) {
  const banner = licenseBanner(root) + '\n'
  for (const name of ['main.js', 'styles.css']) {
    const content = readFileSync(resolve(root, name), 'utf8').replace(/\r\n/g, '\n')
    if (!content.startsWith(banner)) throw Error('Missing or changed license notice: ' + name)
  }
}
