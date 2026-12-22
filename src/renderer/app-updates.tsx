import { useEffect, useState } from 'react'
import type { UpdateState } from '../shared/contracts'
import { Icon } from './visuals'

export function AppUpdateBar({ busy }: { busy: boolean }) {
  const [state, setState] = useState<UpdateState | null>(null)
  const [actionError, setActionError] = useState('')

  useEffect(() => {
    const api = window.convertEverything
    if (!api) return
    let mounted = true
    let received = false
    const unsubscribe = api.onUpdateState(next => {
      received = true
      setState(next)
      setActionError('')
    })
    api.getUpdateState().then(next => {
      if (mounted && !received) setState(next)
    }).catch(() => {
      if (mounted) setActionError('The update service is unavailable.')
    })
    return () => { mounted = false; unsubscribe() }
  }, [])

  async function perform(action: () => Promise<void>, failure: string) {
    setActionError('')
    try { await action() }
    catch { setActionError(failure) }
  }

  if (!state) return actionError ? <div className="update-bar" role="status">{actionError}</div> : null

  const api = window.convertEverything
  let message = ''
  let action = null
  switch (state.status) {
    case 'unavailable':
      message = 'Updates are available in the packaged Windows app.'
      break
    case 'idle':
    case 'current':
    case 'error':
      message = state.status === 'current' ? 'You’re up to date.' : state.status === 'error' ? state.error : ''
      action = <button className="quiet-button" onClick={() => void perform(api.checkForUpdates, 'Could not check for updates.')}>
        <Icon name="retry" size={14}/>Check for updates
      </button>
      break
    case 'checking':
      message = 'Checking for updates…'
      break
    case 'available':
      message = `Version ${state.version} is available.`
      action = <button className="update-button" onClick={() => void perform(api.downloadUpdate, 'Could not start the update download.')}>Download update</button>
      break
    case 'downloading':
      message = `Downloading version ${state.version}… ${state.percent}%`
      action = <progress aria-label="Update download progress" max={100} value={state.percent}/>
      break
    case 'downloaded':
      message = state.error || (busy ? 'Update ready. Finish active jobs to restart.' : `Version ${state.version} is ready to install.`)
      action = <button className="update-button" disabled={busy} onClick={() => void perform(api.installUpdate, 'Wait for your current work to finish before installing the update.')}>Restart &amp; install</button>
      break
    case 'installing':
      message = 'Restarting to install the update…'
      break
  }

  return <section className="update-bar" aria-label="App updates">
    <span className="version">v{state.currentVersion}</span>
    <span className="update-status" role="status">{actionError || message}</span>
    {action}
    <button className="quiet-button" onClick={() => void perform(api.openLicenses, 'Could not open the license notices.')}>Licenses</button>
  </section>
}
