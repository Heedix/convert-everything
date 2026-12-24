import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { writeDocumentFixtures } from '../tests/fixtures/documents.mjs'
import { writePdfFixture } from '../tests/fixtures/pdf.mjs'

// Run against either the packaged directory or an executable extracted from the installer.
const args = process.argv.slice(2)
const nativeDialogs = args.includes('--native-dialogs')
const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
const executablePath = resolve(args.find(arg => arg !== '--native-dialogs') ?? `release/${version}/win-unpacked/Convert Everything.exe`)
const scratch = await mkdtemp(join(tmpdir(), 'convert-everything-smoke-'))
const source = join(scratch, 'Grüne Fläche.png')
const damaged = join(scratch, 'damaged.png')
const output = join(scratch, 'Output files')
const saveAsOutput = join(scratch, 'Save as location')
const profile = join(scratch, 'Profile')
const folderInput = join(scratch, 'Folder import')
const pdfInput = join(scratch, 'Pages Grün.pdf')
const pdfAppendix = join(scratch, 'Appendix.pdf')
let app

async function clickDialogButton(button, title, selection) {
  if (!nativeDialogs) {
    if (title.startsWith('Save ')) {
      await app.evaluate(({ dialog }, { title, selection }) => {
        dialog.showSaveDialog = async (_window, options) => {
          if (options.title !== title) throw new Error('Unexpected save dialog')
          return { canceled: selection === null, filePath: selection ?? '' }
        }
      }, { title, selection })
    }
    return button.click()
  }
  const helper = fileURLToPath(new URL('./select-native-dialog.ps1', import.meta.url))
  const browserPid = await app.evaluate(() => process.pid)
  const driver = promisify(execFile)('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-File', helper,
    '-ProcessId', String(browserPid), '-Title', title, ...(selection === null ? ['-Cancel'] : ['-Selection', selection])
  ], { windowsHide: true, timeout: 35_000 })
  try {
    await Promise.all([driver, button.click()])
  } catch (error) {
    const open = await app.evaluate(({ BrowserWindow, app }) => ({
      pid: process.pid,
      windowEnabled: BrowserWindow.getAllWindows()[0]?.isEnabled(),
      processes: app.getAppMetrics().map(({ type, pid, name }) => ({ type, pid, name }))
    }))
    const page = app.windows()[0]
    console.error('Picker state:', open, await page.getByRole('alert').allTextContents())
    throw error
  }
}

async function dropFile(page, path) {
  const browse = page.getByRole('button', { name: 'Browse files', exact: true })
  await browse.waitFor()
  const input = await page.evaluateHandle(() => {
    const element = document.createElement('input')
    element.type = 'file'
    return element
  })
  await input.asElement().setInputFiles(path)
  await input.evaluate(element => {
    const transfer = new DataTransfer()
    transfer.items.add(element.files[0])
    document.querySelector('[aria-label="Add files"]').dispatchEvent(
      new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })
    )
  })
  await input.dispose()
  const queue = page.getByRole('region', { name: 'File queue', exact: true })
  await queue.getByText(basename(path), { exact: true }).waitFor()
  await browse.waitFor()
}

async function launch() {
  const runtimeEnv = { ...process.env, NODE_PATH: '', ELECTRON_RENDERER_URL: '' }
  if (process.platform === 'win32') {
    // Keep the test driver's Node installation and other developer tools off the app's PATH.
    const pathKey = Object.keys(runtimeEnv).find(key => key.toLowerCase() === 'path') ?? 'Path'
    runtimeEnv[pathKey] = [join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(';')
  }
  app = await electron.launch({
    executablePath,
    cwd: scratch,
    args: [`--user-data-dir=${profile}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
    env: runtimeEnv
  })
  const page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  await page.waitForURL(/^file:/)
  await page.context().setOffline(true)
  await app.evaluate(async ({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    await win.loadURL(win.webContents.getURL())
  })
  await page.getByRole('heading', { name: 'File queue' }).waitFor()
  assert.equal(new URL(page.url()).protocol, 'file:')
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true)
  assert.equal(await app.evaluate(({ app }) => app.getName()), 'Convert Everything')
  assert.equal(await page.title(), 'Convert Everything')
  await page.getByText('Convert Everything', { exact: true }).waitFor()
  const installedVersion = await app.evaluate(({ app }) => app.getVersion())
  const update = await page.evaluate(() => window.convertEverything.getUpdateState())
  assert.equal(update.currentVersion, installedVersion)
  assert.notEqual(update.status, 'unavailable')
  await page.getByRole('region', { name: 'App updates' }).getByText(`v${installedVersion}`, { exact: true }).waitFor()
  await page.getByRole('button', { name: 'Licenses', exact: true }).waitFor()
  const notice = join(await app.evaluate(() => process.resourcesPath), 'licenses', 'THIRD_PARTY_NOTICES.txt')
  assert.match(await readFile(notice, 'utf8'), /GPL-3\.0-only/)
  await app.evaluate(({ shell }, expected) => {
    shell.openPath = async path => path === expected ? '' : 'Unexpected license notice path'
  }, notice)
  await page.evaluate(() => window.convertEverything.openLicenses())
  return page
}

async function verifyYoutube(page) {
  const toolDirectory = join(await app.evaluate(() => process.resourcesPath), 'youtube')
  const run = promisify(execFile)
  const [ytDlp, deno] = await Promise.all(['yt-dlp.exe', 'deno.exe'].map(name =>
    run(join(toolDirectory, name), ['--version'], { windowsHide: true, timeout: 15_000 })))
  assert.match(ytDlp.stdout, /2026\.12\.12/)
  assert.match(deno.stdout, /deno 2\.9\.9/)
  await page.getByRole('button', { name: 'YouTube', exact: true }).click()
  await page.getByRole('heading', { name: 'Download queue' }).waitFor()
  assert.equal((await page.evaluate(() => window.convertEverything.getState())).youtubeAvailable, true)
  const link = page.getByRole('textbox', { name: 'YouTube URL' })
  const preview = page.getByRole('img', { name: 'YouTube video thumbnail' })
  const poster = await sharp({ create: { width: 480, height: 360, channels: 3, background: '#746398' } }).jpeg().toBuffer()
  const thumbnailURL = 'https://i.ytimg.com/vi/BaW_jenozKc/hqdefault.jpg'
  await page.route(thumbnailURL, route => route.fulfill({ contentType: 'image/jpeg', body: poster }))
  await link.fill('https://example.com/watch?v=BaW_jenozKc')
  await page.getByRole('button', { name: 'Download MP3', exact: true }).click()
  await page.getByRole('alert').getByText('Enter a link to one YouTube video.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Dismiss message' }).click()
  assert.equal(await preview.count(), 0)
  await link.fill('https://youtu.be/BaW_jenozKc')
  await preview.waitFor()
  assert.equal(await preview.evaluate(img => img.naturalWidth), 480)
  await link.fill('https://www.youtube.com/shorts/7lCDEYXw3mM')
  await page.getByText('Video thumbnail unavailable.', { exact: true }).waitFor()
  assert.equal(await preview.count(), 0)
  await page.getByLabel('Download format').selectOption('mp4')
  assert.equal(await page.getByRole('button', { name: 'Download MP4', exact: true }).isEnabled(), true)
  await link.fill('https://www.youtube.com/watch?v=BaW_jenozKc&t=10')
  await preview.waitFor()
  await page.unroute(thumbnailURL)
  if (process.env.CONVERT_EVERYTHING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: resolve(`test-results/youtube-${version}.png`) })
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  console.log('Passed bundled YouTube tools, thumbnails, unavailable preview, URL validation and format selection.')
}

async function verifyMedia(page) {
  const tools = join(await app.evaluate(() => process.resourcesPath), 'ffmpeg', 'bin')
  const run = promisify(execFile)
  const make = (options, name) => run(join(tools, 'ffmpeg.exe'), [
    '-nostdin', '-v', 'error', ...options, join(scratch, name)
  ], { windowsHide: true, timeout: 90_000 })
  const sine = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2']
  await make([...sine, '-c:a', 'pcm_s16le'], 'Tone & Raum.wav')
  await make([...sine, '-c:a', 'flac'], 'lossless.flac')
  await make(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=2', ...sine,
    '-c:v', 'mpeg4', '-c:a', 'aac', '-shortest'], 'clip.mp4')
  await make(['-f', 'lavfi', '-i', 'testsrc2=s=960x540:r=30:d=45',
    '-c:v', 'mpeg4', '-q:v', '8', '-threads', '2'], 'cancel.mp4')

  async function assertCodecs(name, expected) {
    const { stdout } = await run(join(tools, 'ffprobe.exe'), [
      '-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'json', join(output, name)
    ], { windowsHide: true, timeout: 15_000 })
    assert.deepEqual(JSON.parse(stdout).streams.map(stream => stream.codec_name), expected)
  }

  const batch = ['Tone & Raum.wav', 'lossless.flac', 'clip.mp4']
  for (const name of batch) await dropFile(page, join(scratch, name))
  await page.getByRole('combobox', { name: 'Output format for from explorer.webp', exact: true }).selectOption('png')
  await page.getByRole('button', { name: 'Convert 4 files', exact: true }).click()
  for (const name of ['Tone & Raum.mp3', 'lossless.wav', 'clip.webm', 'from explorer.png']) {
    await page.getByText(`Saved as ${name}`, { exact: true }).waitFor()
  }
  await assertCodecs('Tone & Raum.mp3', ['mp3'])
  await assertCodecs('lossless.wav', ['pcm_s16le'])
  await assertCodecs('clip.webm', ['vp9', 'opus'])

  await page.getByRole('combobox', { name: 'Output format for clip.mp4', exact: true }).selectOption('mp3')
  await page.getByRole('button', { name: 'Settings for clip.mp4', exact: true }).click()
  await page.getByRole('button', { name: 'Convert again', exact: true }).click()
  await page.getByText('Saved as clip.mp3', { exact: true }).waitFor()
  await assertCodecs('clip.mp3', ['mp3'])
  await page.getByRole('button', { name: 'Batch settings', exact: true }).click()

  await make([...sine, '-c:a', 'pcm_s16le'], 'after.wav')
  await dropFile(page, join(scratch, 'cancel.mp4'))
  await dropFile(page, join(scratch, 'after.wav'))
  await page.getByRole('button', { name: 'Convert 2 files', exact: true }).click()
  await page.waitForFunction(() => {
    const meter = document.querySelector('progress[aria-label="Conversion progress for cancel.mp4"]')
    return meter?.value > 0 && meter.value < 100
  }, null, { timeout: 45_000 })
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) {
    await page.screenshot({ path: resolve('test-results/media-progress.png'), fullPage: true })
  }
  await page.getByRole('button', { name: 'Cancel cancel.mp4', exact: true }).click()
  await page.getByText('Cancelled', { exact: true }).waitFor()
  await page.getByText('Saved as after.mp3', { exact: true }).waitFor()
  await assertCodecs('after.mp3', ['mp3'])
  const outputs = await readdir(output)
  assert.ok(!outputs.some(name => /^\.convert-everything-|^cancel\./.test(name)), 'Cancellation left an output or temporary file')
  assert.ok((await readdir(scratch)).includes('cancel.mp4'), 'Cancellation removed the source')
}

async function verifyFoldersAndDocuments(page) {
  const { docx, odt } = await writeDocumentFixtures(folderInput)
  const nested = join(folderInput, 'Subfolder')
  await mkdir(nested)
  const nestedOdt = join(nested, basename(odt))
  await rename(odt, nestedOdt)
  await writeFile(join(folderInput, 'ignore.txt'), 'Unsupported extension')
  const sourceBytes = await Promise.all([readFile(docx), readFile(nestedOdt)])

  const importButton = page.getByRole('button', { name: 'Import folder', exact: true })
  const preview = page.getByRole('dialog', { name: 'Folder preview', exact: true })
  const entries = preview.getByRole('list', { name: 'Files to import', exact: true })
  const openPreview = async () => {
    await clickDialogButton(importButton, 'Choose source folder', folderInput)
    await preview.getByRole('button', { name: 'Add 1 file to queue', exact: true }).waitFor()
    assert.deepEqual(await entries.getByRole('listitem').allTextContents(), [basename(docx)])
  }

  await openPreview()
  await preview.getByRole('button', { name: 'Cancel', exact: true }).click()
  await preview.waitFor({ state: 'hidden' })
  assert.equal((await page.evaluate(() => window.convertEverything.getState())).files.length, 0)
  await openPreview()
  await preview.getByRole('checkbox', { name: 'Include subfolders', exact: true }).check()
  const confirm = preview.getByRole('button', { name: 'Add 2 files to queue', exact: true })
  await confirm.waitFor()
  assert.deepEqual((await entries.getByRole('listitem').allTextContents()).sort(), [
    basename(docx), join('Subfolder', basename(odt))
  ].sort())
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) {
    await page.screenshot({ path: resolve('test-results/folder-preview.png') })
  }
  await confirm.click()
  await page.getByText(basename(docx), { exact: true }).waitFor()
  await page.getByText(basename(odt), { exact: true }).waitFor()

  const imported = await page.evaluate(() => window.convertEverything.getState())
  assert.deepEqual(imported.files.map(file => file.format).sort(), ['docx', 'odt'])
  if (!imported.libreOfficeAvailable) {
    assert.ok(!process.env.CONVERT_EVERYTHING_SOFFICE, 'LibreOffice override was not detected')
    await page.getByRole('button', { name: 'Download LibreOffice', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Check again', exact: true }).click()
    assert.equal(await page.getByRole('button', { name: 'Convert files', exact: true }).isEnabled(), false)
    console.log('Passed folder preview and missing LibreOffice guidance.')
    return
  }

  await page.getByRole('button', { name: 'Convert 2 files', exact: true }).click()
  for (const [index, name] of ['Sample report.pdf', 'Sample report (2).pdf'].entries()) {
    await page.getByText(`Saved as ${name}`, { exact: true }).waitFor({ timeout: 90_000 })
    const pdf = await readFile(join(output, name))
    assert.equal(pdf.subarray(0, 5).toString('ascii'), '%PDF-')
    assert.match(pdf.subarray(-128).toString('ascii'), /%%EOF\s*$/)
    if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) {
      const artifact = resolve('test-results', index === 0 ? 'docx-export.pdf' : 'odt-export.pdf')
      await writeFile(artifact, pdf)
    }
  }
  assert.deepEqual(await Promise.all([readFile(docx), readFile(nestedOdt)]), sourceBytes)
  assert.ok(!(await readdir(output)).some(name => name.startsWith('.convert-everything-')))
  console.log('Passed native folder preview, nested import and document export.')
}

async function verifyPdfTools(page) {
  const qpdf = join(await app.evaluate(() => process.resourcesPath), 'qpdf', 'bin', 'qpdf.exe')
  const run = promisify(execFile)
  await writePdfFixture(pdfInput, ['Alpha 1', 'Alpha 2', 'Alpha 3'])
  await writePdfFixture(pdfAppendix, ['Beta 1'])
  const original = await readFile(pdfInput)
  const appendix = await readFile(pdfAppendix)

  await dropFile(page, pdfInput)
  await page.getByRole('button', { name: 'PDF editor', exact: true }).click()
  await page.getByRole('heading', { name: 'PDF editor', exact: false }).waitFor()
  const enqueue = page.getByRole('button', { name: 'Save edited PDF', exact: true })
  const choose = operation => page.getByRole('group', { name: 'PDF operation', exact: true })
    .getByRole('button', { name: operation, exact: true }).click()
  const preview = page.getByRole('region', { name: 'PDF page preview', exact: true })
  const viewport = preview.getByRole('region', { name: 'PDF page viewport', exact: true })
  const savedSize = page.getByRole('group', { name: 'Saved PDF size', exact: true })
  async function checkPreview(number) {
    const canvas = preview.getByRole('img', { name: `Preview of page ${number}`, exact: true })
    await canvas.waitFor()
    const hasPageContent = await canvas.evaluate(element => {
      const { width, height } = element
      const pixels = element.getContext('2d').getImageData(0, 0, width, height).data
      for (let offset = 0; offset < pixels.length; offset += 4) {
        if (pixels[offset] < 140 && pixels[offset + 2] > pixels[offset]) return true
      }
      return false
    })
    assert.ok(hasPageContent, 'PDF preview is missing the colored page content')
    const contained = await canvas.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const stage = element.closest('.pdf-preview-stage').getBoundingClientRect()
      return bounds.top >= stage.top && bounds.left >= stage.left && bounds.bottom <= stage.bottom && bounds.right <= stage.right
    })
    assert.ok(contained, 'The rendered PDF page extends beyond the preview stage')
  }
  await checkPreview(1)
  const windowBounds = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]
    const original = win.getBounds()
    win.setSize(440, 430)
    return original
  })
  async function checkLayout(screenshotLabel) {
    await page.getByRole('button', { name: 'Converter', exact: true }).click()
    const converter = await page.evaluate(() => {
      const workspace = document.documentElement
      const drop = document.querySelector('.dropzone').getBoundingClientRect()
      const settings = document.querySelector('.settings').getBoundingClientRect()
      const queue = document.querySelector('.queue-section').getBoundingClientRect()
      return {
        overflow: workspace.scrollWidth > workspace.clientWidth + 1 || settings.right > workspace.clientWidth || drop.right > workspace.clientWidth,
        compact: window.innerWidth <= 740,
        stacked: settings.top >= queue.bottom,
        dropWidth: drop.width,
      }
    })
    assert.ok(!converter.overflow, 'Converter overflows horizontally')
    assert.equal(converter.stacked, converter.compact, 'Converter panels do not reflow at the compact breakpoint')
    if (process.env.CONVERT_EVERYTHING_LAYOUT_SCREENSHOTS && screenshotLabel) {
      await page.screenshot({ path: resolve(`test-results/converter-${screenshotLabel}-0.5.3.png`) })
    }
    await page.getByRole('button', { name: 'PDF editor', exact: true }).click()
    await checkPreview(1)
    const layout = await page.evaluate(() => ({
      width: document.documentElement.clientWidth,
      height: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      previewHeight: document.querySelector('.pdf-preview-stage').clientHeight,
      previewWidth: document.querySelector('.pdf-preview-stage').clientWidth
    }))
    assert.ok(layout.scrollWidth <= layout.width + 1, 'PDF editor overflows horizontally')
    return { ...layout, dropWidth: converter.dropWidth }
  }
  await page.waitForFunction(() => window.innerWidth <= 450)
  const compact = await checkLayout('compact')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].maximize())
  await page.waitForFunction(width => window.innerWidth > width, compact.width)
  const maximized = await checkLayout()
  assert.ok(maximized.previewWidth > compact.previewWidth)
  assert.ok(maximized.dropWidth > compact.dropWidth)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true))
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen()), true)
  await page.waitForFunction(() => window.innerHeight >= screen.height - 2)
  const fullscreen = await checkLayout('wide')
  assert.ok(fullscreen.previewHeight > compact.previewHeight)
  if (fullscreen.height >= 900) {
    assert.ok(await preview.locator('.pdf-pages-strip').evaluate(element => element.getBoundingClientRect().bottom <= window.innerHeight),
      'Fullscreen PDF thumbnails extend below the window')
  }
  if (process.env.CONVERT_EVERYTHING_LAYOUT_SCREENSHOTS) await page.screenshot({ path: resolve('test-results/pdf-fullscreen-0.5.3.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false))
  await page.waitForFunction(height => window.innerHeight < height, fullscreen.height)
  await app.evaluate(({ BrowserWindow }, bounds) => {
    const win = BrowserWindow.getAllWindows()[0]
    win.unmaximize()
    win.setBounds(bounds)
  }, windowBounds)
  await checkLayout()

  const toolbar = preview.getByRole('group', { name: 'PDF zoom', exact: true })
  const magnification = toolbar.getByLabel('PDF magnification', { exact: true })
  const percent = async () => parseInt(await magnification.innerText(), 10)
  const fitPage = toolbar.getByRole('button', { name: 'Fit page', exact: true })
  const fitWidth = toolbar.getByRole('button', { name: 'Fit width', exact: true })
  const fitted = await percent()
  await toolbar.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await toolbar.getByRole('button', { name: 'Zoom in', exact: true }).click()
  const enlarged = await percent()
  assert.ok(enlarged > fitted)
  assert.ok(await viewport.evaluate(element => {
    element.scrollTo(200, 200)
    return element.scrollTop > 0 || element.scrollLeft > 0
  }), 'Zoomed page cannot be scrolled')
  if (process.env.CONVERT_EVERYTHING_LAYOUT_SCREENSHOTS) {
    await viewport.evaluate(element => element.scrollTo(0, 0))
    await preview.screenshot({ path: resolve('test-results/pdf-zoom-0.5.3.png') })
  }
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  await page.getByRole('button', { name: 'PDF editor', exact: true }).click()
  assert.equal(await percent(), enlarged)
  await toolbar.getByRole('button', { name: 'Zoom out', exact: true }).click()
  assert.ok(await percent() < enlarged)
  await fitWidth.click()
  assert.equal(await fitWidth.getAttribute('aria-pressed'), 'true')
  await fitPage.click()
  assert.equal(await fitPage.getAttribute('aria-pressed'), 'true')
  await checkPreview(1)

  async function checkFile(name, expectedPages, artifact, folder = output) {
    const result = page.getByRole('region', { name: 'PDF results', exact: true }).getByRole('listitem')
      .filter({ has: page.getByRole('button', { name: `Preview result ${name}`, exact: true }) })
    await result.waitFor()
    const path = join(folder, name)
    const { stdout } = await run(qpdf, ['--show-npages', path], { windowsHide: true, timeout: 15_000 })
    assert.equal(Number(stdout.trim()), expectedPages)
    const data = await readFile(path)
    const size = result.getByTitle(data.length + ' bytes', { exact: true })
    assert.equal(await size.innerText(), data.length < 1024 ? data.length + ' B' : Math.round(data.length / 1024) + ' KB')
    await savedSize.getByText(name, { exact: true }).waitFor()
    await savedSize.getByTitle(data.length + ' bytes', { exact: true }).waitFor()
    if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) await writeFile(resolve('test-results', artifact + '.pdf'), data)
    return data
  }

  await choose('Compress')
  await enqueue.click()
  const compressed = await checkFile('Pages Grün (compressed).pdf', 3, 'pdf-compressed')
  assert.ok(compressed.length < original.length, 'Lossless compression did not reduce the fixture')
  const savings = Math.round(100 * (1 - compressed.length / original.length))
  await page.getByRole('region', { name: 'PDF results', exact: true }).getByText(savings + '% smaller').waitFor()
  await savedSize.getByText(savings + '% smaller', { exact: true }).waitFor()
  assert.ok(await savedSize.evaluate(element => {
    const rect = element.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= window.innerHeight
  }), 'The saved size is outside the visible window')
  if (process.env.CONVERT_EVERYTHING_LAYOUT_SCREENSHOTS) {
    await page.getByRole('complementary', { name: 'Edit PDF', exact: true })
      .screenshot({ path: resolve('test-results/pdf-output-size.png') })
  }

  await choose('Keep pages')
  const range = page.getByLabel('Pages to keep', { exact: true })
  await range.fill('4')
  await enqueue.click()
  await page.getByRole('alert').getByText('The PDF has 3 pages.').waitFor()
  await range.fill('')
  const pageThree = preview.getByRole('button', { name: 'Page 3', exact: true })
  await pageThree.click()
  assert.equal(await pageThree.getAttribute('aria-pressed'), 'true')
  await checkPreview(3)
  await preview.getByRole('button', { name: 'Page 1', exact: true }).click()
  assert.equal(await range.inputValue(), '3,1')
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  await page.getByRole('heading', { name: 'File converter', exact: false }).waitFor()
  await page.getByRole('button', { name: 'PDF editor', exact: true }).click()
  assert.equal(await range.inputValue(), '3,1')
  await checkPreview(1)
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) await page.screenshot({ path: resolve('test-results/pdf-editor-selection.png') })
  await enqueue.click()
  await checkFile('Pages Grün (pages).pdf', 2, 'pdf-kept')

  await choose('Remove pages')
  await page.getByLabel('Pages to remove', { exact: true }).fill('2–3')
  await enqueue.click()
  await checkFile('Pages Grün (trimmed).pdf', 1, 'pdf-trimmed')

  await choose('Rotate pages')
  await preview.getByRole('button', { name: 'Page 2', exact: true }).click()
  await enqueue.click()
  await checkFile('Pages Grün (rotated).pdf', 3, 'pdf-rotated')

  await choose('Merge')
  await clickDialogButton(page.getByRole('button', { name: 'Add PDFs', exact: true }), 'Add PDFs', pdfAppendix)
  await page.getByRole('combobox', { name: 'Add PDF to merge order', exact: true }).selectOption({ label: 'Appendix.pdf' })
  await page.getByRole('button', { name: 'Move Appendix.pdf up', exact: true }).click()
  const order = page.getByRole('list', { name: 'Merge order', exact: true })
  assert.match(await order.getByRole('listitem').first().innerText(), /Appendix.pdf/)
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) await page.screenshot({ path: resolve('test-results/pdf-editor.png') })
  const mergedName = 'Combined Grün.pdf'
  await clickDialogButton(page.getByRole('button', { name: 'Save as…', exact: true }), 'Save edited PDF as', join(saveAsOutput, mergedName))
  const merged = await checkFile(mergedName, 4, 'pdf-merged', saveAsOutput)
  await page.getByRole('button', { name: `Preview result ${mergedName}`, exact: true }).click()
  await preview.getByRole('heading', { name: mergedName, exact: true }).waitFor()
  await preview.getByTitle(merged.length + ' bytes', { exact: true }).waitFor()
  await checkPreview(1)
  assert.deepEqual(await readFile(pdfInput), original)
  assert.deepEqual(await readFile(pdfAppendix), appendix)
  assert.ok(!(await readdir(output)).some(name => name.startsWith('.convert-everything-')))
  await page.getByRole('button', { name: 'Converter', exact: true }).click()
  console.log('Passed compact, maximized and fullscreen layouts on both tabs, PDF zoom and all five PDF edits.')
}

try {
  await mkdir(output)
  await mkdir(saveAsOutput)
  await mkdir(folderInput)
  const png = await sharp({ create: { width: 32, height: 19, channels: 4, background: '#00000000' } }).png().toBuffer()
  await writeFile(source, png)
  await writeFile(damaged, png.subarray(0, 20))
  const existing = join(output, 'Grüne Fläche.jpg')
  await writeFile(existing, 'existing output')
  const page = await launch()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  if (!nativeDialogs) {
    await app.evaluate(({ dialog }, { source, output, folderInput, pdfAppendix }) => {
      dialog.showOpenDialog = async (_win, options) => ({
        canceled: false, filePaths: [options.title === 'Choose source folder' ? folderInput
          : options.title === 'Add PDFs' ? pdfAppendix : options.properties.includes('openDirectory') ? output : source]
      })
    }, { source, output, folderInput, pdfAppendix })
  }
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) {
    const folder = resolve('test-results')
    await mkdir(folder, { recursive: true })
    await page.screenshot({ path: join(folder, 'empty.png') })
  }
  await dropFile(page, damaged)
  await clickDialogButton(page.getByRole('button', { name: 'Browse files' }), 'Add files', source)
  await page.getByText(basename(source), { exact: true }).waitFor()
  const imported = await page.evaluate(() => window.convertEverything.getState())
  assert.equal(imported.files.find(file => file.name === basename(source)).format, 'png')
  assert.equal(imported.files.find(file => file.name === basename(damaged)).status, 'invalid')
  const saveAs = page.getByRole('button', { name: 'Save as…', exact: true })
  await clickDialogButton(saveAs, 'Save converted file as', null)
  assert.deepEqual(await readdir(saveAsOutput), [])
  assert.deepEqual(await page.evaluate(() => window.convertEverything.getState()), imported)
  const customName = 'Converted Grün.jpeg'
  await clickDialogButton(saveAs, 'Save converted file as', join(saveAsOutput, customName))
  await page.getByText(`Saved as ${customName}`, { exact: true }).waitFor()
  assert.equal((await sharp(join(saveAsOutput, customName)).metadata()).format, 'jpeg')
  await page.getByRole('button', { name: `Settings for ${basename(source)}`, exact: true }).click()
  await clickDialogButton(page.getByRole('button', { name: /^Output folder/ }), 'Choose output folder', output)
  await page.getByRole('button', { name: 'Convert again', exact: true }).click()
  const converted = 'Grüne Fläche (2).jpg'
  await page.getByText(`Saved as ${converted}`, { exact: true }).waitFor()
  const result = await sharp(join(output, converted)).metadata()
  assert.equal(result.format, 'jpeg')
  assert.deepEqual([result.width, result.height], [32, 19])
  const pixels = await sharp(join(output, converted)).raw().toBuffer()
  assert.ok(pixels.every(value => value > 250), 'Transparent pixels should use the default white matte')
  assert.deepEqual(await readFile(source), png)
  assert.equal(await readFile(existing, 'utf8'), 'existing output')
  assert.deepEqual((await readdir(output)).sort(), [basename(existing), converted].sort())
  await verifyYoutube(page)
  await page.getByRole('button', { name: 'Batch settings', exact: true }).click()
  // Transfer a real, OS-backed File through the drop target and sandboxed preload.
  const dropped = join(scratch, 'from explorer.webp')
  await sharp(png).webp().toFile(dropped)
  await dropFile(page, dropped)
  await verifyMedia(page)
  if (process.env.CONVERT_EVERYTHING_SCREENSHOTS) {
    await page.screenshot({ path: resolve('test-results/queue.png'), fullPage: true })
  }
  await page.getByRole('button', { name: 'Clear all', exact: true }).click()
  await page.getByText('No files in the queue', { exact: true }).waitFor()
  await verifyFoldersAndDocuments(page)
  await page.getByRole('button', { name: 'Clear all', exact: true }).click()
  await page.getByText('No files in the queue', { exact: true }).waitFor()
  await verifyPdfTools(page)
  await page.getByRole('button', { name: 'Clear all', exact: true }).click()
  await page.getByLabel('Output format', { exact: true }).selectOption('png')
  await page.waitForFunction(async () => (await window.convertEverything.getState()).preferences.format === 'png')
  assert.deepEqual(errors, [])
  await app.close()
  app = undefined
  const restarted = await launch()
  await restarted.waitForFunction(() => document.querySelector('#output-format')?.value === 'png')
  console.log('Passed packaged offline image and media conversion, all four media profiles, progress, cancellation and queue recovery.')
} catch (error) {
  // Report the workflow failure even if Windows holds the scratch directory open.
  console.error(error)
  if (app) {
    const page = app.windows()[0]
    if (page) console.error('Desktop state:', await page.evaluate(() => window.convertEverything.getState()).catch(() => null), await page.getByRole('alert').allTextContents().catch(() => []))
  }
  throw error
} finally {
  await app?.close()
  if (dirname(scratch) === tmpdir() && basename(scratch).startsWith('convert-everything-smoke-')) {
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 })
  }
}
