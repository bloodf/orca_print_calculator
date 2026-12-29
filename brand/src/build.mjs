// Copy approved exports verbatim. Re-rendering the SVG changes the PNG bytes.
//   node brand/src/build.mjs <directory containing orca_print_calculator.svg and its PNGs>
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const input = process.argv[2]
if (!input) throw new Error('Expected the directory of approved icon exports')
const brand = process.env.BRAND_DIR || join(dirname(fileURLToPath(import.meta.url)), '..')
const id = 'orca_print_calculator'
function copy(suffix, ...paths) {
  for (const path of paths) {
    const target = join(brand, path)
    mkdirSync(dirname(target), { recursive: true })
    copyFileSync(join(input, id + suffix), target)
  }
}

copy('.svg', 'src/logo-mark-1024.svg', 'logo.svg', 'logo-dark.svg')
copy('-1024.png', 'logo-1024.png')
copy('-512.png', 'logo-512.png')
copy('-40.png', 'plugin-icon.png')
if (!process.env.BRAND_DIR) {
  copy('.svg', '../ui/src/icon.svg')
  copy('-512.png', `../assets/marketing/source/${id}-workshop-tile.png`, `../assets/orca-cloud/${id}-tile.png`)
}
