import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const lock = JSON.parse(await readFile('package-lock.json', 'utf8'))
const renderer = new Set([
  'node_modules/react', 'node_modules/react-dom', 'node_modules/scheduler',
  'node_modules/pdfjs-dist', 'node_modules/@fontsource-variable/dm-sans', 'node_modules/@fontsource/space-mono',
])
const additional = new Map([
  ['saxes', 'build/saxes-LICENSE.txt'],
  ['lazy-val', 'build/lazy-val-LICENSE.txt'],
])
const collected = new Set()
const notices = ['npm components used by Convert Everything\n']

for (const [directory, entry] of Object.entries(lock.packages)) {
  if (!directory || (entry.dev && !renderer.has(directory))) continue
  if (entry.os && !entry.os.includes('win32')) continue
  if (entry.cpu && !entry.cpu.includes('x64')) continue
  const contents = await readFile(join(directory, 'package.json'), 'utf8').catch(error => {
    if (entry.optional && error.code === 'ENOENT') return null
    throw error
  })
  if (!contents) continue
  const packageInfo = JSON.parse(contents)
  const { name, version, license } = packageInfo
  const label = `${name}@${version}`
  if (collected.has(label)) continue
  collected.add(label)
  const entries = await readdir(directory, { withFileTypes: true })
  const files = entries.filter(file => file.isFile() && /^(?:licen[cs]e|copying|notice)(?:[._-]|$)/i.test(file.name))
  const extra = additional.get(name)
  if (!files.length && !extra) throw new Error(`Missing license text for ${label}`)
  const repository = typeof packageInfo.repository === 'string' ? packageInfo.repository : packageInfo.repository?.url
  notices.push(`\n${'='.repeat(72)}\n${label} | ${license ?? 'See license text'}`)
  if (repository) notices.push(`Source repository: ${repository}`)
  if (entry.resolved) notices.push(`Published package: ${entry.resolved}`)
  for (const file of files) notices.push(`\n${file.name}\n${await readFile(join(directory, file.name), 'utf8')}`)
  if (extra) notices.push(`\n${await readFile(extra, 'utf8')}`)
}

await mkdir('build', { recursive: true })
await writeFile('build/npm-licenses.txt', notices.join('\n') + '\n')
console.log(`Collected license texts for ${collected.size} npm components.`)
