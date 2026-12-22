import { EventEmitter } from 'node:events'
import type { AppUpdater, UpdateCheckResult } from 'electron-updater'
import { describe, expect, it, vi } from 'vitest'
import { AppUpdates } from '../src/main/app-updates'

const updateInfo = { version: '0.8.0', files: [], path: 'installer.exe', sha512: '', releaseDate: '' }
const available: UpdateCheckResult = { isUpdateAvailable: true, updateInfo, versionInfo: updateInfo }

function client() {
  return Object.assign(new EventEmitter(), {
    checkForUpdates: vi.fn<AppUpdater['checkForUpdates']>().mockResolvedValue(available),
    downloadUpdate: vi.fn<AppUpdater['downloadUpdate']>().mockResolvedValue(['installer.exe']),
    quitAndInstall: vi.fn(),
    autoDownload: true, autoInstallOnAppQuit: true, allowPrerelease: true, allowDowngrade: true, disableWebInstaller: false,
  })
}

describe('application updates', () => {
  it('does not perform updates in an unpackaged app', async () => {
    const updates = new AppUpdates('0.7.0', null, vi.fn())
    await updates.check()
    await updates.download()
    updates.install()
    expect(updates.snapshot()).toEqual({ currentVersion: '0.7.0', status: 'unavailable' })
  })

  it('checks, downloads with progress, and installs only when requested', async () => {
    const updater = client()
    const notify = vi.fn()
    const updates = new AppUpdates('0.7.0', updater as unknown as AppUpdater, notify)
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.allowPrerelease).toBe(false)
    expect(updater.allowDowngrade).toBe(false)
    await Promise.all([updates.check(), updates.check()])
    expect(updater.checkForUpdates).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ status: 'available', version: '0.8.0' })
    updates.install()
    expect(updater.quitAndInstall).not.toHaveBeenCalled()

    updater.downloadUpdate.mockImplementationOnce(async () => {
      updater.emit('download-progress', { percent: 45.6 })
      expect(updates.snapshot()).toMatchObject({ status: 'downloading', percent: 46 })
      return ['installer.exe']
    })
    await Promise.all([updates.download(), updates.download()])
    expect(updater.downloadUpdate).toHaveBeenCalledTimes(1)
    expect(updates.snapshot()).toMatchObject({ status: 'downloaded', version: '0.8.0' })
    expect(updater.quitAndInstall).not.toHaveBeenCalled()
    updates.install()
    updates.install()
    expect(updater.quitAndInstall).toHaveBeenCalledExactlyOnceWith(true, true)
    expect(updates.installing).toBe(true)
  })

  it('allows another check after offline and download failures', async () => {
    const updater = client()
    const updates = new AppUpdates('0.7.0', updater as unknown as AppUpdater, vi.fn())
    updater.checkForUpdates.mockRejectedValueOnce(new Error('offline'))
    await updates.check()
    expect(updates.snapshot().status).toBe('error')
    updater.checkForUpdates.mockResolvedValueOnce({ ...available, isUpdateAvailable: false })
    await updates.check()
    expect(updates.snapshot().status).toBe('current')
    await updates.check()
    updater.downloadUpdate.mockRejectedValueOnce(new Error('network error'))
    await updates.download()
    expect(updates.snapshot().status).toBe('error')
    await updates.check()
    await updates.download()
    expect(updates.snapshot().status).toBe('downloaded')
  })
})
