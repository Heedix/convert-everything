import type { AppUpdater } from 'electron-updater'
import type { UpdateState, UpdateStatus } from '../shared/contracts'

export class AppUpdates {
  private state: UpdateStatus

  constructor(private currentVersion: string, private updater: AppUpdater | null, private notify: (state: UpdateState) => void) {
    this.state = { status: updater ? 'idle' : 'unavailable' }
    if (!updater) return

    updater.autoDownload = false
    updater.autoInstallOnAppQuit = false
    updater.allowPrerelease = false
    updater.allowDowngrade = false
    updater.disableWebInstaller = true

    updater.on('download-progress', progress => {
      if (this.state.status === 'downloading') {
        this.set({ ...this.state, percent: Math.min(100, Math.max(0, Math.round(progress.percent))) })
      }
    })
    updater.on('error', error => {
      console.error('Application update:', error)
      if (this.state.status === 'installing') {
        this.set({ status: 'downloaded', version: this.state.version, error: 'Installation could not start. Try restarting again.' })
      }
    })
  }

  snapshot(): UpdateState {
    return { currentVersion: this.currentVersion, ...this.state }
  }

  get installing() { return this.state.status === 'installing' }

  private set(state: UpdateStatus) {
    this.state = state
    this.notify(this.snapshot())
  }

  async check() {
    if (!this.updater || !['idle', 'current', 'error'].includes(this.state.status)) return
    this.set({ status: 'checking' })
    try {
      const result = await this.updater.checkForUpdates()
      if (!result) this.set({ status: 'unavailable' })
      else if (result.isUpdateAvailable) this.set({ status: 'available', version: result.updateInfo.version })
      else this.set({ status: 'current' })
    } catch (error) {
      this.set({ status: 'error', error: 'Could not check for updates. Check your connection or try again later.' })
    }
  }

  async download() {
    if (!this.updater || this.state.status !== 'available') return
    const { version } = this.state
    this.set({ status: 'downloading', version, percent: 0 })
    try {
      await this.updater.downloadUpdate()
      this.set({ status: 'downloaded', version })
    } catch (error) {
      this.set({ status: 'error', error: 'Could not download the update. Check your connection or try again later.' })
    }
  }

  install() {
    if (!this.updater || this.state.status !== 'downloaded') return
    const { version } = this.state
    this.set({ status: 'installing', version })
    try { this.updater.quitAndInstall(true, true) }
    catch (error) {
      console.error('Application update:', error)
      this.set({ status: 'downloaded', version, error: 'Installation could not start. Try restarting again.' })
    }
  }
}
