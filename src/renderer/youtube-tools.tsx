import { useState } from 'react'
import type { FileItem, OutputFolder, YoutubeFormat } from '../shared/contracts'
import { youtubeVideoId } from '../shared/youtube'
import { formatSize } from './file-options'
import { Icon } from './visuals'

const statusLabels = {
  ready: 'Ready', invalid: 'Unsupported', queued: 'Queued', running: 'Downloading',
  done: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
}

function YoutubeThumbnail({ videoId }: { videoId: string }) {
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading')

  return <div className="youtube-thumbnail">
    {status !== 'ready' && <p className="field-note" role="status">
      {status === 'loading' ? 'Loading video thumbnail…' : 'Video thumbnail unavailable.'}
    </p>}
    {status !== 'unavailable' && <img
      alt="YouTube video thumbnail"
      src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`}
      referrerPolicy="no-referrer"
      hidden={status === 'loading'}
      onLoad={() => setStatus('ready')}
      onError={() => setStatus('unavailable')}
    />}
  </div>
}

export function YoutubeTools({ files, folder, available }: { files: FileItem[]; folder: OutputFolder | null; available: boolean }) {
  const [url, setUrl] = useState('')
  const [format, setFormat] = useState<YoutubeFormat>('mp3')
  const [starting, setStarting] = useState(false)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const api = window.convertEverything
  const busy = (file: FileItem) => file.status === 'queued' || file.status === 'running'
  const inactive = files.filter(file => !busy(file))
  let videoId: string | undefined
  if (url.trim()) {
    try { videoId = youtubeVideoId(url) } catch { /* Wait for a complete video link. */ }
  }

  async function perform(action: () => Promise<void>) {
    setError('')
    try { await action() } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The operation could not be completed.')
    }
  }

  async function start() {
    if (!folder || !available || starting || !url.trim()) return
    setStarting(true)
    await perform(async () => {
      await api.startYoutube(folder.id, url.trim(), format)
      setUrl('')
    })
    setStarting(false)
  }

  async function refresh() {
    setChecking(true)
    await perform(() => api.refreshYoutube())
    setChecking(false)
  }

  return <main className="workspace youtube-workspace">
    <header className="intro">
      <h1>YouTube downloader<span aria-hidden="true">.</span></h1>
      <p>Save a YouTube video as MP4 or extract its audio as MP3.</p>
    </header>
    {error && <div className="error-banner" role="alert"><Icon name="alert"/><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Dismiss message"><Icon name="close" size={16}/></button></div>}
    <div className="columns">
      <div className="files-column youtube-column">
        <form className="youtube-link-panel settings" onSubmit={event => { event.preventDefault(); void start() }}>
          <header className="settings-title"><div className="settings-symbol"><Icon name="video" size={18}/></div><h2>Video link</h2></header>
          <div className="settings-body">
            <div className="field">
              <label htmlFor="youtube-url">YouTube URL</label>
              <input id="youtube-url" type="url" required value={url} onChange={event => setUrl(event.target.value)} placeholder="https://www.youtube.com/watch?v=…" disabled={starting}/>
              <p className="field-note">Supports individual videos, Shorts and share links. Download content you own or have permission to save.</p>
              {videoId && <YoutubeThumbnail key={videoId} videoId={videoId}/>}
            </div>
          </div>
        </form>
        <section className="queue-section" aria-labelledby="youtube-queue-heading">
          <div className="queue-heading">
            <div><h2 id="youtube-queue-heading">Download queue</h2><span className="queue-count">{files.length}</span></div>
            {files.length > 0 && <button className="quiet-button" disabled={!inactive.length} onClick={() => void perform(() => api.removeFiles(inactive.map(file => file.id)))}>Clear inactive</button>}
          </div>
          {!files.length ? <div className="empty-queue">
            <div className="empty-icon"><Icon name="video" size={25}/></div>
            <h3>No downloads yet</h3><p>Paste a video link to get started.</p>
          </div> : <ul className="queue-list">
            {files.map(file => <li className="file-row" key={file.id}>
              <div className="file-badge"><Icon name={file.youtubeFormat === 'mp3' ? 'audio' : 'video'} size={20}/></div>
              <div className="file-details"><strong title={file.name}>{file.name}</strong><span>{file.youtubeFormat?.toUpperCase()}{file.size > 0 && ' · ' + formatSize(file.size)}</span></div>
              <span className={`status status-${file.status}`}><i/>{statusLabels[file.status]}</span>
              <div className="row-actions">
                {file.status === 'done' && <button className="icon-button" title="Show download in File Explorer" aria-label="Show download in File Explorer" onClick={() => void perform(() => api.revealFile(file.id))}><Icon name="open" size={16}/></button>}
                {busy(file) ? <button className="icon-button" title="Cancel download" aria-label={`Cancel ${file.name}`} onClick={() => void perform(() => api.cancelJob(file.id))}><Icon name="stop" size={15}/></button>
                  : <button className="icon-button" title="Remove download" aria-label={`Remove ${file.name}`} onClick={() => void perform(() => api.removeFiles([file.id]))}><Icon name="close" size={15}/></button>}
              </div>
              {file.status === 'running' && <div className="file-progress"><progress aria-label="Download progress" max={100} value={file.progress}/>{file.progress !== undefined && <span>{file.progress}%</span>}</div>}
              {(file.error || file.outputName) && <p className={`file-note${file.error ? ' problem' : ''}`}>{file.error || 'Saved as ' + file.outputName}</p>}
            </li>)}
          </ul>}
        </section>
      </div>
      <aside className="settings" aria-label="Download settings">
        <header className="settings-title"><div className="settings-symbol"><Icon name="options" size={18}/></div><h2>Download settings</h2></header>
        <div className="settings-body">
          <div className="field">
            <label htmlFor="youtube-format">Download format</label>
            <div className="select-wrap"><select id="youtube-format" value={format} onChange={event => setFormat(event.target.value as YoutubeFormat)}>
              <option value="mp3">MP3 · audio only</option><option value="mp4">MP4 · video</option>
            </select><Icon name="chevron" size={16}/></div>
            <p className="field-note">{format === 'mp3' ? 'High-quality variable bitrate audio.' : 'H.264 video with audio, up to 1080p when available.'}</p>
          </div>
          {!available && <section className="office-notice" aria-label="YouTube downloader setup">
            <h3><Icon name="alert" size={15}/>Downloader setup required</h3>
            <p>Install yt-dlp and Deno using Windows Package Manager, then check again.</p>
            <div className="office-actions"><button className="link-button" onClick={() => void perform(() => api.openYoutubeSetup())}>Installation guide<Icon name="open" size={12}/></button>
              <button className="link-button" disabled={checking} onClick={() => void refresh()}>{checking ? 'Checking…' : 'Check again'}</button></div>
          </section>}
        </div>
        <div className="destination">
          <span className="field-label" id="youtube-folder-label">Output folder</span>
          <button className="folder-button" aria-labelledby="youtube-folder-label youtube-folder-name" title={folder?.name || 'Choose output folder'} onClick={() => void perform(() => api.pickFolder())}><Icon name="folder" size={17}/><span id="youtube-folder-name">{folder?.name || 'Choose folder…'}</span><Icon name="chevron" size={14}/></button>
        </div>
        <div className="convert-area">
          <button className="convert-button" disabled={!available || !folder || !url.trim() || starting} onClick={() => void start()}><Icon name="arrow" size={18}/>{starting ? 'Starting…' : 'Download ' + format.toUpperCase()}</button>
        </div>
      </aside>
    </div>
  </main>
}
