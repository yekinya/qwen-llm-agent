import { readFileSync } from 'node:fs'

const variants = readFileSync(new URL('./fox.txt', import.meta.url), 'utf8')
  .trimEnd().split('\n\n').map(face => face.split('\n'))
const { columns = Infinity, rows = Infinity } = process.stdout
// Leave room for the title, workspace details, prompt and status lines.
const face = variants.find(lines => lines.length + 14 <= rows && lines.every(line => line.length <= columns))
  ?? variants.at(-1)

const depth = process.stdout.isTTY && process.env.TERM !== 'dumb' && !process.env.NO_COLOR
  ? process.stdout.getColorDepth()
  : 1
const palette = depth >= 8
  ? [203, 209, 215, 221, 227, 191, 155, 119, 84, 79, 80, 81, 75, 69, 105, 141, 177]
  : [91, 93, 92, 96, 94, 95]
const coloredFace = face.map((line, index) => {
  if (depth < 4) return line
  const shade = palette[Math.round(index / (face.length - 1) * (palette.length - 1))]
  const color = depth >= 8 ? `38;5;${shade}` : shade
  return `\x1b[${color}m${line}\x1b[0m`
})

const title = 'Qwen4 Local CLI'
const width = Math.max(...face.map(line => line.length))
console.log([...coloredFace, ' '.repeat(Math.floor((width - title.length) / 2)) + title].join('\n'))
