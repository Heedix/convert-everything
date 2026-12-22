import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import yauzl from 'yauzl'

const run = promisify(execFile)
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const cache = resolve('vendor', `third-party-sources-${version}`)
const release = resolve('release', version)
const ffmpegBinary = 'ffmpeg-n9.1-55-g7b14643730-win64-lgpl-shared-9.1.zip'
const ffmpegHash = '05e6a1318a8074f6e37cb4b83d0d45e09e4d21ee8156691c471da3a4f5cb7743'

function githubArchive(repository, revision, filename) {
  return { filename, url: `https://codeload.github.com/${repository}/zip/${revision}` }
}

const sources = [
  githubArchive('FFmpeg/FFmpeg', '7b146437302f8fa39c94e26a088cc1b9ca0483fc', 'ffmpeg-source.zip'),
  githubArchive('FFmpeg-Builds/FFmpeg-Builds', 'ffcad35d070bd4931eca7d11357d5bf17a106f5a', 'ffmpeg-build-recipes.zip'),
  githubArchive('yt-dlp/yt-dlp', '86991dfea6bcfd83eb25c29579026f60460aed13', 'yt-dlp-build-source.zip'),
  { filename: 'yt-dlp-2026.12.12.tar.gz', url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/yt-dlp.tar.gz', sha256: '8376e3b29d340851a8e17fe1d061dc78c9e9ff137f0e3bc21581105039acec25' },
  { filename: 'Python-3.14.11.tgz', url: 'https://www.python.org/ftp/python/3.14.11/Python-3.14.11.tgz' },
  { filename: 'deno-2.9.9-source.tar.gz', url: 'https://github.com/denoland/deno/releases/download/v2.9.9/deno_src.tar.gz', sha256: 'c48174b9df60e734a2748b8c3b12d2302b26ab83675b2d1a7f1d79ac1b9edf01' },
  githubArchive('qpdf/qpdf', 'v12.4.3', 'qpdf-12.4.3-source.zip'),
  githubArchive('lovell/sharp', '51a990faa26ade5586a4934ac9673c98d8893326', 'sharp-0.35.5-source.zip'),
  githubArchive('libvips/libvips', '24ad4d042940e6bf99a68871ba886ca8847c9c82', 'libvips-8.18.7-source.zip'),
  githubArchive('libvips/build-win64-mxe', 'ef19ca09af2453d127453d677c849ccb37cf5694', 'libvips-windows-build-recipes.zip'),
  githubArchive('kleisauke/mxe', 'c36160b231e66e1cbe032ed54aef7617e8b259da', 'libvips-mxe-recipes.zip'),
  githubArchive('lovell/sharp-libvips', 'v1.3.4', 'sharp-libvips-build-recipes.zip'),
  githubArchive('fribidi/fribidi', '15393e4937aa95bcf865d92143735746aeb654fa', 'ffmpeg-fribidi-source.zip'),
  githubArchive('BtbN/gmplib', 'f9095918ead819c0a2340232891b5acac24b8085', 'ffmpeg-gmp-source.zip'),
  githubArchive('libgme/game-music-emu', '8238afd9503a59ffcec0e2685584d5ce819ad7c6', 'ffmpeg-game-music-emu-source.zip'),
  githubArchive('GNOME/glib', '5cf924587ed152260d85c6ca8733546bcad5ee42', 'ffmpeg-glib-source.zip'),
  githubArchive('GNOME/pango', '6bd640fdbdfe4d751cc17e0fff25caa6a372d303', 'ffmpeg-pango-source.zip'),
  githubArchive('GNOME/librsvg', 'a6ab2529560de5e17551a9ca3ed9e8a9b9bc9a2e', 'ffmpeg-librsvg-source.zip'),
  githubArchive('zeromq/libzmq', '46493370217ac135246617fa2f6ac819d8b61bfc', 'ffmpeg-libzmq-source.zip'),
  githubArchive('kcat/openal-soft', '0609c8df5848040a13d67d790ac65ed95fad265f', 'ffmpeg-openal-soft-source.zip'),
  githubArchive('njh/twolame', '6fced852d4d5cfad58cf9dbe3ea619b08e87d398', 'ffmpeg-twolame-source.zip'),
  githubArchive('xiph/opus', 'f1afc4222aff7c5456d27581ec618ae64158fbe1', 'ffmpeg-opus-source.zip'),
  githubArchive('xiph/vorbis', '1b75110b5a2754ba1931d82dd83cb822b266a21d', 'ffmpeg-vorbis-source.zip'),
  githubArchive('webmproject/libvpx', '7e000a41a7727d5b9477dbbe5727431560d6a16c', 'ffmpeg-libvpx-source.zip'),
  githubArchive('webmproject/libwebp', '67b8354c37d21f36d6d5cdd027ca0bcf94d3243d', 'ffmpeg-libwebp-source.zip'),
  githubArchive('xiph/ogg', '06a5e0262cdc28aa4ae6797627a783b5010440f0', 'ffmpeg-ogg-source.zip'),
  githubArchive('madler/zlib', '99623ef7097352da7993ba614161fd6a311e046e', 'ffmpeg-zlib-source.zip'),
  githubArchive('GNOME/libxml2', '21c8223ac091b81d5914c52eb20b1b063e29cb92', 'ffmpeg-libxml2-source.zip'),
  githubArchive('libass/libass', '21b5a54fceff49c126c201d4b51c6445287a5072', 'ffmpeg-libass-source.zip'),
  githubArchive('xiph/theora', '28fd5ec77f0ad0e07a371cef1047828116f6bd8a', 'ffmpeg-theora-source.zip'),
  githubArchive('cisco/openh264', '1bca62311e447fd9c39fc93de2c4b96cd5ce971c', 'ffmpeg-openh264-source.zip'),
  githubArchive('uclouvain/openjpeg', '8314119b067c0fc77834731168daaebd379fdb12', 'ffmpeg-openjpeg-source.zip'),
  { filename: 'lame-r7153-COPYING.txt', url: 'https://svn.code.sf.net/p/lame/svn/!svn/bc/7153/trunk/lame/COPYING' },
  { filename: 'lame-r7153-LICENSE.txt', url: 'https://svn.code.sf.net/p/lame/svn/!svn/bc/7153/trunk/lame/LICENSE' },
]

async function hash(path) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(path)) digest.update(chunk)
  return digest.digest('hex')
}

async function fetchSource(source) {
  const path = join(cache, source.filename)
  let sha256 = await hash(path).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!sha256) {
    const temporary = path + '.download'
    try {
      await run('curl.exe', ['--fail', '--location', '--silent', '--show-error', '--retry', '2', '--connect-timeout', '20', '--max-time', '300', '--output', temporary, source.url])
      sha256 = await hash(temporary)
      if (source.sha256 && sha256 !== source.sha256) throw new Error(`Checksum failed for ${source.filename}`)
      await rename(temporary, path)
    } finally { await rm(temporary, { force: true }) }
  }
  if (source.sha256 && sha256 !== source.sha256) throw new Error(`Checksum failed for ${source.filename}`)
  console.log(`Source available: ${source.filename}`)
  return { ...source, sha256, size: (await stat(path)).size }
}

async function readZipTexts(path, select) {
  const archive = await yauzl.openPromise(path, { lazyEntries: true, autoClose: false })
  const entries = []
  try {
    for await (const entry of archive.eachEntry()) {
      if (!select(entry.fileName)) continue
      const stream = await archive.openReadStreamPromise(entry)
      const chunks = []
      for await (const chunk of stream) chunks.push(chunk)
      entries.push([entry.fileName, Buffer.concat(chunks).toString('utf8')])
    }
  } finally { archive.close() }
  return entries
}

await mkdir(cache, { recursive: true })
await mkdir(release, { recursive: true })
const manifest = []
for (let index = 0; index < sources.length; index += 3) {
  const batch = await Promise.all(sources.slice(index, index + 3).map(fetchSource))
  manifest.push(...batch)
}

const nativeLicenses = ['Additional native library license and copyright texts from pinned upstream sources.']
for (const source of manifest.filter(source => /^(?:ffmpeg-|libvips-|sharp-|qpdf-).*source\.zip$/.test(source.filename))) {
  const entries = await readZipTexts(join(cache, source.filename), name => /^[^/]+\/(?:licen[cs]e|copying|copyright|notice|patents)(?:[._-][^/]*)?$/i.test(name))
  for (const [file, contents] of entries) nativeLicenses.push(`\n${'='.repeat(72)}\n${source.filename} / ${file}\n${contents}`)
}
for (const filename of ['lame-r7153-COPYING.txt', 'lame-r7153-LICENSE.txt']) {
  nativeLicenses.push(`\n${'='.repeat(72)}\n${filename}\n${await readFile(join(cache, filename), 'utf8')}`)
}
await writeFile('build/native-license-notices.txt', nativeLicenses.join('\n') + '\n')

const recipes = await readZipTexts(join(cache, 'ffmpeg-build-recipes.zip'), name => /\/scripts\.d\/.*\.sh$/.test(name))
const refs = recipes.map(([file, source]) => {
  const pins = source.split(/\r?\n/).filter(line => /^SCRIPT_(?:REPO|COMMIT|REV|BRANCH|TAG|URL|VERSION|SHA\w*)=/.test(line))
  return pins.length ? `${file}\n${pins.join('\n')}` : ''
}).filter(Boolean)
await writeFile(join(cache, 'ffmpeg-dependency-source-references.txt'), [
  'Pinned repositories and source revisions from the supplied upstream build recipes.',
  'The recipes include the scripts, patches, download commands and variant selection needed to obtain and build the dependency sources.',
  'See ffmpeg-buildconf.txt for the exact features configured in the distributed binary.',
  '', ...refs,
].join('\n\n') + '\n')

const { stdout, stderr } = await run(resolve('vendor/ffmpeg/bin/ffmpeg.exe'), ['-buildconf'])
await writeFile(join(cache, 'ffmpeg-buildconf.txt'), stdout + stderr)

const lock = await readZipTexts(join(cache, 'yt-dlp-build-source.zip'), name => name.endsWith('/uv.lock'))
const pythonSources = []
for (const [, contents] of lock) {
  for (const section of contents.split('[[package]]').slice(1)) {
    const name = section.match(/^name = "([^"]+)"/m)?.[1]
    const version = section.match(/^version = "([^"]+)"/m)?.[1]
    const sdist = section.match(/^sdist = \{ url = "([^"]+)", hash = "sha256:([a-f0-9]+)"/m)
    if (name && version && sdist) pythonSources.push({ name, version, url: sdist[1], sha256: sdist[2] })
  }
}
await writeFile(join(cache, 'yt-dlp-dependency-sources.json'), JSON.stringify(pythonSources, null, 2) + '\n')
const windowsPythonPackages = new Set([
  'altgraph', 'brotli', 'certifi', 'cffi', 'charset-normalizer', 'curl-cffi', 'idna', 'mutagen',
  'packaging', 'pefile', 'pycparser', 'pycryptodomex', 'pyinstaller', 'pyinstaller-hooks-contrib',
  'pywin32-ctypes', 'requests', 'setuptools', 'urllib3', 'websockets', 'yt-dlp-ejs',
])
const mirroredPythonSources = pythonSources.filter(source => windowsPythonPackages.has(source.name)).map(source => ({
  filename: `python-${source.name}-${source.version}.tar.gz`, url: source.url, sha256: source.sha256,
}))
for (let index = 0; index < mirroredPythonSources.length; index += 3) {
  const batch = await Promise.all(mirroredPythonSources.slice(index, index + 3).map(fetchSource))
  manifest.push(...batch)
}

const { stdout: cargoLock } = await run('tar.exe', ['-xOf', join(cache, 'deno-2.9.9-source.tar.gz'), 'deno/Cargo.lock'], { maxBuffer: 8 * 1024 * 1024 })
const rustSources = []
for (const section of cargoLock.split('[[package]]').slice(1)) {
  const name = section.match(/^name = "([^"]+)"/m)?.[1]
  const version = section.match(/^version = "([^"]+)"/m)?.[1]
  const source = section.match(/^source = "([^"]+)"/m)?.[1]
  const checksum = section.match(/^checksum = "([a-f0-9]+)"/m)?.[1]
  if (!name || !version || !source) continue
  const url = source.startsWith('registry+https://github.com/rust-lang/crates.io-index')
    ? `https://static.crates.io/crates/${name}/${name}-${version}.crate` : source
  rustSources.push({ name, version, url, sha256: checksum })
}
await writeFile(join(cache, 'deno-dependency-sources.json'), JSON.stringify(rustSources, null, 2) + '\n')
await copyFile('THIRD_PARTY_NOTICES.txt', join(cache, 'THIRD_PARTY_NOTICES.txt'))
await copyFile('LICENSE', join(cache, 'GPL-3.0.txt'))
await copyFile('vendor/ffmpeg/LICENSE.txt', join(cache, 'FFmpeg-LGPL-3.0.txt'))
await copyFile('vendor/youtube/_internal/THIRD_PARTY_LICENSES.txt', join(cache, 'yt-dlp-THIRD_PARTY_LICENSES.txt'))
await copyFile('node_modules/@img/sharp-win32-x64/versions.json', join(cache, 'sharp-libvips-versions.json'))
await copyFile('node_modules/@img/sharp-win32-x64/README.md', join(cache, 'sharp-libvips-notices.md'))
await copyFile('build/npm-licenses.txt', join(cache, 'npm-licenses.txt'))
await copyFile('build/libvips-LGPL-2.1.txt', join(cache, 'libvips-LGPL-2.1.txt'))
await copyFile('build/native-license-notices.txt', join(cache, 'native-license-notices.txt'))
await copyFile('SOURCE_DISTRIBUTION.md', join(cache, 'SOURCE_DISTRIBUTION.md'))
await writeFile(join(cache, 'source-archives.json'), JSON.stringify(manifest, null, 2) + '\n')

const archiveName = `Convert-Everything-Third-Party-Sources-${version}.zip`
const archive = join(release, archiveName)
const temporaryArchive = archive + '.download.zip'
const included = [
  ...manifest.map(source => source.filename), 'source-archives.json', 'ffmpeg-dependency-source-references.txt',
  'ffmpeg-buildconf.txt', 'yt-dlp-dependency-sources.json', 'THIRD_PARTY_NOTICES.txt', 'GPL-3.0.txt',
  'FFmpeg-LGPL-3.0.txt', 'yt-dlp-THIRD_PARTY_LICENSES.txt', 'sharp-libvips-versions.json',
  'sharp-libvips-notices.md', 'npm-licenses.txt', 'libvips-LGPL-2.1.txt',
  'deno-dependency-sources.json', 'SOURCE_DISTRIBUTION.md', 'native-license-notices.txt',
]
try {
  await run('tar.exe', ['-a', '-c', '-f', temporaryArchive, '-C', cache, ...included])
  await rename(temporaryArchive, archive)
} finally { await rm(temporaryArchive, { force: true }) }

const original = resolve('vendor', ffmpegBinary)
if (await hash(original) !== ffmpegHash) throw new Error('The original FFmpeg binary archive does not match the pinned build.')
await copyFile(original, join(release, ffmpegBinary))
console.log(`Created ${basename(archive)} and preserved the verified FFmpeg binary archive.`)
