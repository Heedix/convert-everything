import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { copyFile, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import electronBuilder from 'electron-builder'
import asar from '@electron/asar'
import yaml from 'js-yaml'
import { _electron as electron } from 'playwright-core'

const run = promisify(execFile)
const { build, Platform, Arch } = electronBuilder
const root = resolve('.')
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const nextVersion = version.replace(/\d+$/, patch => String(Number(patch) + 1))
assert.notEqual(nextVersion, version)
const unique = randomUUID()
const name = `convert-everything-update-qa-${unique}`
const productName = `Convert Everything Update QA ${unique}`
const scratch = join(root, 'tmp', name)
const installed = join(scratch, 'installed')
const nextRelease = join(scratch, 'next')
const executable = join(installed, `${productName}.exe`)
const uninstaller = join(installed, `Uninstall ${productName}.exe`)
const config = yaml.load(await readFile('electron-builder.yml', 'utf8'))
let application
let appProcess

function versionOnDisk() {
  asar.uncacheAll()
  const contents = asar.extractFile(join(installed, 'resources', 'app.asar'), 'package.json')
  return JSON.parse(contents).version
}

async function eventually(check, timeout = 120_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check().catch(() => false)) return
    await delay(500)
  }
  throw new Error('The update did not finish in time.')
}

async function qaProcesses() {
  const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    'Get-Process -Name $env:CE_QA_PROCESS -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:CE_QA_EXECUTABLE } | ForEach-Object Id'],
  { windowsHide: true, env: { ...process.env, CE_QA_PROCESS: productName, CE_QA_EXECUTABLE: executable } })
  return stdout.split(/\r?\n/).map(line => Number(line.trim())).filter(Number.isInteger).filter(pid => pid > 0)
}

async function buildSetup(output, packageVersion, url) {
  const configPath = join(scratch, `builder-${packageVersion}.yml`)
  await writeFile(configPath, yaml.dump({
    ...config, appId: `app.converteverything.update-qa.${unique}`, productName,
    directories: { output },
    extraMetadata: { name, productName, version: packageVersion },
    // The app's production update code and NSIS installer are exercised with an
    // independent installation identity. Conversion tools are unnecessary here.
    extraResources: [],
    publish: { provider: 'generic', url, useMultipleRangeRequest: false },
    nsis: { ...config.nsis, guid: unique, artifactName: 'Update-QA-${version}.${ext}', createDesktopShortcut: false, createStartMenuShortcut: false },
  }))
  await build({
    targets: Platform.WINDOWS.createTarget(['nsis'], Arch.x64), publish: 'never',
    config: configPath,
  })
  return join(output, `Update-QA-${packageVersion}.exe`)
}

await mkdir(scratch, { recursive: false }).catch(async error => {
  if (error.code !== 'ENOENT') throw error
  await mkdir(dirname(scratch), { recursive: true })
  await mkdir(scratch)
})

const allowed = new Set(['latest.yml', `Update-QA-${nextVersion}.exe`, `Update-QA-${nextVersion}.exe.blockmap`, `Update-QA-${version}.exe.blockmap`])
const downloads = new Set()
const server = createServer(async (request, response) => {
  const file = basename(new URL(request.url, 'http://127.0.0.1').pathname)
  if (!allowed.has(file)) { response.writeHead(404).end(); return }
  try {
    const path = join(nextRelease, file)
    const { size } = await stat(path)
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '')
    const start = range ? Number(range[1]) : 0
    const end = range && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1
    if (start > end || start >= size) { response.writeHead(416).end(); return }
    const headers = { 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' }
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    response.writeHead(range ? 206 : 200, headers)
    downloads.add(file)
    if (request.method === 'HEAD') { response.end(); return }
    const body = createReadStream(path, { start, end })
    body.on('error', () => response.destroy())
    response.on('close', () => body.destroy())
    body.pipe(response)
  } catch { response.writeHead(404).end() }
})

try {
  await new Promise((done, reject) => server.once('error', reject).listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${server.address().port}/`
  const firstSetup = await buildSetup(join(scratch, 'first'), version, url)
  await buildSetup(nextRelease, nextVersion, url)
  await copyFile(firstSetup + '.blockmap', join(nextRelease, basename(firstSetup) + '.blockmap'))

  await run(firstSetup, ['/S', '/currentuser', `/D=${installed}`], { windowsHide: true, timeout: 240_000 })
  assert.equal(versionOnDisk(), version)
  application = await electron.launch({ executablePath: executable, cwd: scratch, args: [`--user-data-dir=${join(scratch, 'profile')}`] })
  appProcess = application.process()
  const page = await application.firstWindow()
  await page.getByText(`Version ${nextVersion} is available.`).waitFor({ timeout: 60_000 })
  await page.getByRole('button', { name: 'Download update' }).click()
  await page.getByText(`Version ${nextVersion} is ready to install.`).waitFor({ timeout: 180_000 })
  await page.getByRole('button', { name: 'Restart & install' }).click()
  await eventually(async () => appProcess.exitCode !== null)
  await eventually(async () => versionOnDisk() === nextVersion)
  await eventually(async () => (await qaProcesses()).length > 0)
  assert(downloads.has('latest.yml'))
  assert(downloads.has(`Update-QA-${nextVersion}.exe`))
  console.log(`Passed packaged update ${version} → ${nextVersion}: check, download, install, and automatic relaunch.`)
} finally {
  if (application && appProcess?.exitCode === null) await application.close().catch(() => {})
  for (const pid of await qaProcesses().catch(() => [])) {
    await run('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }).catch(() => {})
  }
  if (await stat(uninstaller).then(info => info.isFile(), () => false)) {
    assert.equal(dirname(await realpath(uninstaller)), await realpath(installed))
    await run(uninstaller, ['/S', '/currentuser'], { windowsHide: true, timeout: 120_000 })
  }
  server.closeAllConnections()
  server.close()
  // These names are unique to this test. Never touch the production profile or cache.
  for (const path of [join(process.env.APPDATA, productName), join(process.env.LOCALAPPDATA, `${name}-updater`), scratch]) {
    const resolved = await realpath(path).catch(() => null)
    if (!resolved) continue
    assert.equal(relative(dirname(path), resolved), basename(path))
    await rm(resolved, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 })
  }
}
