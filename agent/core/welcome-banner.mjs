import portrait from './van-gogh.json' with {type:'json'}

const title = 'Geurim Agent'
const reservedRows = 14 // Title, workspace details, prompt and status lines.
const reset = '\x1b[0m'

// Each character has a matching ink. The palette pairs RGB and xterm-256
// backgrounds/foregrounds. A null background lets the night sky blend in.
function ink([background, foreground, paper, pen], depth) {
  const rgb = hex => hex.match(/../g).map(value => parseInt(value, 16)).join(';')
  if (depth >= 24)
    return '\x1b[' + (background ? '48;2;' + rgb(background) : '49') + ';38;2;' + rgb(foreground) + 'm'
  if (depth >= 8)
    return '\x1b[' + (paper === null ? '49' : '48;5;' + paper) + ';38;5;' + pen + 'm'
  // On basic terminals preserve the shapes using foreground colors alone.
  const [r,g,b] = rgb(foreground).split(';').map(Number)
  return '\x1b[' + (b > r ? 96 : g > r ? 36 : g < 155 ? 91 : 93) + 'm'
}

function colorDepth() {
  if (!process.stdout.isTTY || process.env.TERM === 'dumb' || process.env.NO_COLOR !== undefined) return 1
  if (['truecolor', '24bit'].includes(process.env.COLORTERM)) return 24
  return process.stdout.getColorDepth()
}

export function welcomeBanner(columns = Infinity, rows = Infinity, depth = colorDepth()) {
  const face = portrait.variants.find(v => v.width <= columns && v.chars.length + reservedRows <= rows)
  if (!face) return title.slice(0, columns)
  const gap = face.chars.length + reservedRows < rows ? '\n' : ''
  const caption = gap + ' '.repeat(Math.floor((face.width - title.length) / 2)) + title
  if (depth < 4) return [...face.chars, caption].join('\n')

  const inks = new Map(Object.entries(portrait.palette).map(([key, colors]) => [key, ink(colors, depth)]))
  const lines = face.chars.map((text, i) => {
    let previous = reset, line = ''
    for (let j = 0; j < text.length; j++) {
      const next = inks.get(face.colors[i][j]) ?? reset
      if (next !== previous) line += next
      line += text[j]
      previous = next
    }
    return line + reset
  })
  return [...lines, '\x1b[1m' + caption + reset].join('\n')
}
