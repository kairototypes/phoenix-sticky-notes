import { rmSync } from 'node:fs'
for (const name of ['../main.js','../artifacts/']) {
  rmSync(new URL(name, import.meta.url), { recursive: true, force: true })
}
