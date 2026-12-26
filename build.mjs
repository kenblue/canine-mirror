import {copyFileSync, mkdirSync} from 'node:fs'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {siteFiles} from './site-files.mjs'

process.chdir(dirname(fileURLToPath(import.meta.url)))
for (const file of siteFiles) {
  const target='docs/'+file
  mkdirSync(dirname(target),{recursive:true})
  copyFileSync(file,target)
}
copyFileSync('node_modules/three/LICENSE','docs/three-LICENSE.txt')
