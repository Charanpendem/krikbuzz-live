import { readFileSync, writeFileSync, copyFileSync } from 'node:fs'
const icons =
  'audio-lines bell bell-ring radio table trophy history rotate-ccw fast-forward messages-square message-circle send mic circle-user-round activity check shield-check chevron-left chevron-right chevron-down lock x target map-pin volume-2 volume-x log-out medal clock-3 user-round chevrons-right cloud-off refresh-cw headphones rewind zap bell-off check-check notebook-text bot arrow-up trending-up chart-no-axes-column'.split(
    ' '
  )
const symbols = icons.map((id) => {
  const svg = readFileSync('node_modules/lucide-static/icons/' + id + '.svg', 'utf8')
  return (
    '<symbol id="' +
    id +
    '" viewBox="0 0 24 24">' +
    svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.indexOf('</svg>')) +
    '</symbol>'
  )
})
writeFileSync(
  'public/icons.svg',
  '<svg xmlns="http://www.w3.org/2000/svg">' + symbols.join('') + '</svg>'
)
copyFileSync(
  'node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  'public/sans.woff2'
)
let notices = ''
for (const lib of ['@fontsource-variable/dm-sans', 'lucide-static']) {
  notices += lib + '\n' + readFileSync('node_modules/' + lib + '/LICENSE', 'utf8') + '\n'
}
writeFileSync('THIRD-PARTY.txt', notices)
