import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell } from 'electron'
import { autoUpdater } from 'electron-updater'
import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { channels } from '../shared/channels'
import { FORMAT_LABELS, SOURCE_EXTENSIONS, validSettings, type JobRequest, type OutputFormat, type PdfPreviewAsset } from '../shared/contracts'
import { findLibreOffice } from '../engine/document'
import { outputExtension } from '../engine/output'
import { FolderImports } from './folder-import'
import { AppUpdates } from './app-updates'
import { Preferences } from './preferences'
import { Workspace } from './workspace'

if (!app.isPackaged) app.setName('Convert Everything')

let workspace: Workspace | undefined
let preferences: Preferences | undefined
const folderImports = new FolderImports()
let quitting = false
let cleanedUp = false

async function launch() {
  const indexPath = join(__dirname, '../renderer/index.html')
  const uiURL = new URL((!app.isPackaged && process.env.ELECTRON_RENDERER_URL) || pathToFileURL(indexPath).href)
  Menu.setApplicationMenu(null)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const win = new BrowserWindow({
    title: 'Convert Everything',
    width: 1280, height: 840, minWidth: 440, minHeight: 430,
    show: false, autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('will-attach-webview', event => event.preventDefault())

  const store = preferences = Preferences.forDesktop(
    app.getPath('userData'), app.getPath('appData'), app.commandLine.hasSwitch('user-data-dir'),
  )
  const toolBase = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'vendor')
  const toolBin = join(toolBase, 'ffmpeg', 'bin')
  const previewAssets = app.isPackaged ? join(process.resourcesPath, 'pdfjs') : join(app.getAppPath(), 'node_modules', 'pdfjs-dist')
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const mediaTools = { ffmpeg: join(toolBin, 'ffmpeg' + suffix), ffprobe: join(toolBin, 'ffprobe' + suffix) }
  const [settings, soffice] = await Promise.all([store.read(), findLibreOffice()])
  const desk: Workspace = workspace = new Workspace(settings, () => {
    if (!quitting && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channels.state, desk.snapshot())
    }
  }, mediaTools, soffice, join(toolBase, 'qpdf', 'bin', 'qpdf' + suffix), join(toolBase, 'youtube'))
  await desk.refreshYoutube()
  const updates = new AppUpdates(app.getVersion(), app.isPackaged && process.platform === 'win32' ? autoUpdater : null, state => {
    if (!quitting && !win.isDestroyed() && !win.webContents.isDestroyed()) {
      win.webContents.send(channels.updateState, state)
    }
  })
  let pendingRequests = 0

  function handle<Args extends unknown[]>(channel: string, action: (...args: Args) => unknown) {
    ipcMain.handle(channel, async (event, ...args) => {
      const frame = event.senderFrame
      if (quitting || updates.installing || !frame || win.isDestroyed() || event.sender !== win.webContents ||
          frame !== win.webContents.mainFrame || frame.url.split('#')[0] !== uiURL.href) {
        throw new Error('This request is unavailable.')
      }
      pendingRequests++
      try { return await action(...args as Args) }
      finally { pendingRequests-- }
    })
  }

  handle(channels.getState, () => desk.snapshot())
  handle(channels.getUpdateState, () => updates.snapshot())
  handle(channels.openLicenses, async () => {
    const path = app.isPackaged
      ? join(process.resourcesPath, 'licenses', 'THIRD_PARTY_NOTICES.txt')
      : join(app.getAppPath(), 'THIRD_PARTY_NOTICES.txt')
    const error = await shell.openPath(path)
    if (error) throw new Error('The license notices could not be opened.')
  })
  handle(channels.checkForUpdates, () => updates.check())
  handle(channels.downloadUpdate, () => updates.download())
  handle(channels.installUpdate, () => {
    if (pendingRequests > 1 || desk.snapshot().files.some(file => file.status === 'queued' || file.status === 'running')) {
      throw new Error('Wait for your current work to finish before installing the update.')
    }
    updates.install()
  })
  handle(channels.pickFiles, async (pdfOnly?: boolean) => {
    const result = await dialog.showOpenDialog(win, {
      title: pdfOnly === true ? 'Add PDFs' : 'Add files', properties: ['openFile', 'multiSelections'],
      filters: pdfOnly === true ? [{ name: 'PDF documents', extensions: ['pdf'] }] : [
        { name: 'Supported files', extensions: [...SOURCE_EXTENSIONS] },
        { name: 'All files', extensions: ['*'] },
      ],
    })
    if (!result.canceled) await desk.importFiles(result.filePaths)
  })
  handle(channels.addDroppedFiles, (paths: unknown) => {
    if (!Array.isArray(paths) || !paths.every(path => typeof path === 'string' && isAbsolute(path) && !path.includes('\0'))) {
      throw new Error('Drop files from File Explorer.')
    }
    return desk.importFiles(paths)
  })
  handle(channels.chooseImportFolder, async () => {
    const result = await dialog.showOpenDialog(win, { title: 'Choose source folder', properties: ['openDirectory'] })
    if (result.canceled || !result.filePaths.length) return null
    return folderImports.choose(result.filePaths[0])
  })
  handle(channels.previewImportFolder, (id: string, includeSubfolders: boolean) => folderImports.rescan(id, includeSubfolders))
  handle(channels.importFolder, (id: string) => {
    const { paths, root } = folderImports.take(id)
    return desk.importFiles(paths, root)
  })
  handle(channels.refreshLibreOffice, () => desk.refreshLibreOffice())
  handle(channels.openLibreOfficeDownload, () => shell.openExternal('https://www.libreoffice.org/download/'))
  handle(channels.refreshYoutube, () => desk.refreshYoutube())
  handle(channels.openYoutubeSetup, () => shell.openExternal('https://github.com/yt-dlp/yt-dlp/wiki/Installation'))
  handle(channels.startYoutube, (folderId: string, url: unknown, format: unknown) => desk.startYoutube(folderId, url, format))
  handle(channels.pickFolder, async () => {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose output folder', properties: ['openDirectory', 'createDirectory'],
    })
    if (!result.canceled && result.filePaths.length) desk.selectFolder(result.filePaths[0])
  })
  handle(channels.startJobs, (folderId: string, requests: JobRequest[]) => desk.start(folderId, requests))
  handle(channels.saveJobAs, (request: JobRequest) => desk.saveJobAs(request,
    (defaultPath, format) => chooseSavePath('Save converted file as', defaultPath, format)))
  handle(channels.startPdfEdit, (folderId: string, request: unknown) => desk.startPdfEdit(folderId, request))
  handle(channels.savePdfAs, (request: unknown) => desk.savePdfAs(request,
    (defaultPath, format) => chooseSavePath('Save edited PDF as', defaultPath, format)))
  async function chooseSavePath(title: string, defaultPath: string, format: OutputFormat) {
    const extensions = format === 'jpeg' ? ['jpg', 'jpeg'] : [outputExtension(format)]
    const result = await dialog.showSaveDialog(win, {
      title, defaultPath, filters: [{ name: FORMAT_LABELS[format], extensions }], properties: ['dontAddToRecent'],
    })
    if (!result.canceled && result.filePath) return result.filePath
  }
  handle(channels.readPdfPreview, (fileId: string) => desk.readPdfPreview(fileId))
  handle(channels.readPdfPreviewAsset, async (kind: PdfPreviewAsset, filename: unknown) => {
    if (typeof filename !== 'string') throw new Error('Invalid PDF preview resource.')
    let directory: string
    if (kind === 'cMapUrl' && /^[a-z0-9_-]+\.bcmap$/i.test(filename)) directory = 'cmaps'
    else if (kind === 'standardFontDataUrl' && /^[a-z0-9_-]+\.(?:pfb|ttf)$/i.test(filename)) directory = 'standard_fonts'
    else if (kind === 'wasmUrl' && ['jbig2.wasm', 'openjpeg.wasm', 'qcms_bg.wasm'].includes(filename)) directory = 'wasm'
    else throw new Error('Invalid PDF preview resource.')
    return new Uint8Array(await readFile(join(previewAssets, directory, filename)))
  })
  handle(channels.cancelJob, (id: string) => desk.cancel(id))
  handle(channels.removeFiles, (ids: string[]) => desk.remove(ids))
  handle(channels.revealFile, async (id: string) => {
    const path = desk.completedPath(id)
    if (!await stat(path).then(info => info.isFile(), () => false)) throw new Error('The converted file was moved or deleted.')
    shell.showItemInFolder(path)
  })
  handle(channels.savePreferences, async (settings: unknown) => {
    if (!validSettings(settings)) throw new Error('The conversion settings are unsupported.')
    await store.write(settings)
    desk.setPreferences(settings)
  })
  win.once('ready-to-show', () => win.show())
  await win.loadURL(uiURL.href)
  void updates.check()
}

app.whenReady().then(launch).catch(error => {
  dialog.showErrorBox('Convert Everything could not start', String(error))
  app.quit()
})
app.on('window-all-closed', () => app.quit())
app.on('before-quit', event => {
  if (cleanedUp) return
  event.preventDefault()
  if (quitting) return
  quitting = true
  folderImports.close()
  void Promise.allSettled([workspace?.shutdown(), preferences?.flush()]).then(() => {
    cleanedUp = true
    app.quit()
  })
})
