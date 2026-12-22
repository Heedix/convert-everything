import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { channels } from '../shared/channels'
import type { ConvertEverythingAPI, Snapshot, UpdateState } from '../shared/contracts'

const bridge: ConvertEverythingAPI = {
  getState: () => ipcRenderer.invoke(channels.getState),
  getUpdateState: () => ipcRenderer.invoke(channels.getUpdateState),
  openLicenses: () => ipcRenderer.invoke(channels.openLicenses),
  checkForUpdates: () => ipcRenderer.invoke(channels.checkForUpdates),
  downloadUpdate: () => ipcRenderer.invoke(channels.downloadUpdate),
  installUpdate: () => ipcRenderer.invoke(channels.installUpdate),
  onUpdateState: listener => {
    const callback = (_event: Electron.IpcRendererEvent, state: UpdateState) => listener(state)
    ipcRenderer.on(channels.updateState, callback)
    return () => { ipcRenderer.removeListener(channels.updateState, callback) }
  },
  pickFiles: pdfOnly => ipcRenderer.invoke(channels.pickFiles, pdfOnly),
  addDroppedFiles: files => {
    const paths = files.map(file => webUtils.getPathForFile(file)).filter(Boolean)
    return ipcRenderer.invoke(channels.addDroppedFiles, paths)
  },
  pickFolder: () => ipcRenderer.invoke(channels.pickFolder),
  chooseImportFolder: () => ipcRenderer.invoke(channels.chooseImportFolder),
  previewImportFolder: (id, includeSubfolders) => ipcRenderer.invoke(channels.previewImportFolder, id, includeSubfolders),
  importFolder: id => ipcRenderer.invoke(channels.importFolder, id),
  refreshLibreOffice: () => ipcRenderer.invoke(channels.refreshLibreOffice),
  openLibreOfficeDownload: () => ipcRenderer.invoke(channels.openLibreOfficeDownload),
  refreshYoutube: () => ipcRenderer.invoke(channels.refreshYoutube),
  openYoutubeSetup: () => ipcRenderer.invoke(channels.openYoutubeSetup),
  startYoutube: (folderId, url, format) => ipcRenderer.invoke(channels.startYoutube, folderId, url, format),
  startJobs: (folderId, jobs) => ipcRenderer.invoke(channels.startJobs, folderId, jobs),
  saveJobAs: job => ipcRenderer.invoke(channels.saveJobAs, job),
  startPdfEdit: (folderId, request) => ipcRenderer.invoke(channels.startPdfEdit, folderId, request),
  savePdfAs: request => ipcRenderer.invoke(channels.savePdfAs, request),
  readPdfPreview: fileId => ipcRenderer.invoke(channels.readPdfPreview, fileId),
  readPdfPreviewAsset: (kind, filename) => ipcRenderer.invoke(channels.readPdfPreviewAsset, kind, filename),
  cancelJob: id => ipcRenderer.invoke(channels.cancelJob, id),
  removeFiles: ids => ipcRenderer.invoke(channels.removeFiles, ids),
  revealFile: id => ipcRenderer.invoke(channels.revealFile, id),
  savePreferences: settings => ipcRenderer.invoke(channels.savePreferences, settings),
  onState: listener => {
    const callback = (_event: Electron.IpcRendererEvent, state: Snapshot) => listener(state)
    ipcRenderer.on(channels.state, callback)
    return () => { ipcRenderer.removeListener(channels.state, callback) }
  },
}

contextBridge.exposeInMainWorld('convertEverything', bridge)
