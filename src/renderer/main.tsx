import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans/wght.css'
import '@fontsource/space-mono/latin-400.css'
import { DEFAULT_SETTINGS, FORMATS, FORMAT_LABELS, isDocumentFormat, isImageFormat, PDF_OPERATION_LABELS, SOURCE_FORMATS } from '../shared/contracts'
import type { ConversionSettings, FileItem, FileStatus, OutputFormat, Snapshot } from '../shared/contracts'
import { BrandMark, FormatArt, Icon } from './visuals'
import { compressionSavings, fileOptions, formatDuration, formatSize, profileDescription } from './file-options'
import { FolderImport } from './folder-import'
import { PdfTools } from './pdf-tools'
import { YoutubeTools } from './youtube-tools'
import { AppUpdateBar } from './app-updates'
import './styles.css'

type Overrides = Record<string, Partial<ConversionSettings>>
const initial: Snapshot = { files: [], folder: null, preferences: DEFAULT_SETTINGS, libreOfficeAvailable: false, youtubeAvailable: false }
const statusLabels: Record<FileStatus, string> = {
  ready: 'Ready', invalid: 'Unsupported', queued: 'Queued', running: 'Converting',
  done: 'Completed', failed: 'Failed', cancelled: 'Cancelled',
}

function isBusy(item: FileItem) {
  return item.status === 'queued' || item.status === 'running'
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : 'The operation could not be completed.'
}

function App() {
  const [snapshot, setSnapshot] = useState(initial)
  const [defaults, setDefaults] = useState(DEFAULT_SETTINGS)
  const [overrides, setOverrides] = useState<Overrides>({})
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const [adding, setAdding] = useState(false)
  const [starting, setStarting] = useState(false)
  const [officeCheck, setOfficeCheck] = useState<'idle' | 'checking' | 'checked'>('idle')
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'converter' | 'pdf' | 'youtube'>('converter')
  const [pdfEntry, setPdfEntry] = useState<{ fileId: string | null; revision: number } | null>(null)
  const dragDepth = useRef(0)
  const preferencesLoaded = useRef(false)
  const saveChain = useRef(Promise.resolve())
  const settingsHeading = useRef<HTMLHeadingElement>(null)
  const settingTrigger = useRef<HTMLButtonElement | null>(null)
  const { folder } = snapshot
  const files = snapshot.files.filter(file => !file.youtubeFormat)
  const rows = files.map(file => fileOptions(file, defaults, overrides[file.id]))
  const selectedRow = rows.find(row => row.file.id === selectedId)
  const selected = selectedRow?.file
  const settings = selectedRow?.settings ?? defaults
  const pending = rows.filter(row => row.file.status === 'ready' && row.file.format !== 'pdf')
  const batchRows = pending.length ? pending : rows.filter(row => row.outputs.length)
  const choices: readonly OutputFormat[] = selectedRow?.outputs ?? (batchRows.length
    ? FORMATS.filter(format => batchRows.some(row => row.outputs.includes(format))) : FORMATS)
  // If every file inherits the same fallback profile, show it in the batch panel.
  const firstFormat = batchRows[0]?.settings.format
  const commonFormat = batchRows.every(row => row.valid && row.settings.format === firstFormat) ? firstFormat : undefined
  const panelFormat = choices.includes(settings.format) ? settings.format : selected ? undefined : commonFormat
  const profileSource = selected ?? (batchRows.length === 1 ? batchRows[0].file : undefined)
  const extractAudio = selected ? selected.format === 'mp4' : batchRows.length > 0 && batchRows.every(row => row.file.format === 'mp4')
  const profile = panelFormat && profileDescription(panelFormat, profileSource)
  const selectedBusy = !!selected && isBusy(selected)
  const removable = files.filter(file => !isBusy(file))
  const activeCount = files.length - removable.length
  const missingFormat = pending.some(row => !row.valid)
  const variedProfiles = !selected && batchRows.some(row => row.valid && row.settings.format !== panelFormat)
  const eligible = selectedRow ? (!selectedBusy && selected?.status !== 'invalid' ? [selectedRow] : []) : pending
  const targets = eligible.filter(row => row.valid && (row.settings.format !== 'pdf' || snapshot.libreOfficeAvailable))
  const needsOffice = !snapshot.libreOfficeAvailable && (panelFormat === 'pdf' || eligible.some(row => row.settings.format === 'pdf' && row.valid))
  const canStart = !!folder && targets.length > 0 && !starting

  useEffect(() => {
    const api = window.convertEverything
    if (!api) {
      setError('The desktop connection is unavailable. Reopen Convert Everything to reconnect.')
      return
    }
    let mounted = true
    let stateReceived = false
    const update = (state: Snapshot) => {
      if (!mounted) return
      if (!preferencesLoaded.current) {
        setDefaults(state.preferences)
        preferencesLoaded.current = true
      }
      setSnapshot(state)
    }
    const unsubscribe = api.onState(state => {
      stateReceived = true
      update(state)
    })
    api.getState().then(state => { if (!stateReceived) update(state) }).catch(problem => { if (mounted) setError(messageOf(problem)) })
    return () => { mounted = false; unsubscribe() }
  }, [])

  useEffect(() => {
    // Block Chromium's default file navigation, including drops outside the target.
    const prevent = (event: DragEvent) => event.preventDefault()
    window.addEventListener('dragover', prevent)
    window.addEventListener('drop', prevent)
    return () => { window.removeEventListener('dragover', prevent); window.removeEventListener('drop', prevent) }
  }, [])

  function perform(operation: () => Promise<void>) {
    setError('')
    return Promise.resolve().then(operation).catch(problem => setError(messageOf(problem)))
  }

  async function add(dropped?: File[]) {
    if (adding || (dropped && !dropped.length)) return
    setAdding(true)
    await perform(() => dropped ? window.convertEverything.addDroppedFiles(dropped) : window.convertEverything.pickFiles())
    setAdding(false)
  }

  function updateSettings(patch: Partial<ConversionSettings>, id?: string) {
    if (id) {
      setOverrides(current => ({ ...current, [id]: { ...current[id], ...patch } }))
      return
    }
    const changed = { ...defaults, ...patch }
    setDefaults(changed)
    saveChain.current = saveChain.current.then(() => window.convertEverything.savePreferences(changed)).catch(problem => setError(messageOf(problem)))
  }

  function resetOverrides(ids: string[]) {
    setOverrides(current => {
      const changed = { ...current }
      ids.forEach(id => { delete changed[id] })
      return changed
    })
  }

  async function remove(items: FileItem[]) {
    const ids = items.map(file => file.id)
    await perform(async () => {
      await window.convertEverything.removeFiles(ids)
      resetOverrides(ids)
      if (selectedId && ids.includes(selectedId)) setSelectedId(null)
    })
  }

  function edit(item: FileItem, trigger: HTMLButtonElement) {
    settingTrigger.current = trigger
    setSelectedId(item.id)
    requestAnimationFrame(() => settingsHeading.current?.focus())
  }

  function showBatch() {
    setSelectedId(null)
    settingTrigger.current?.focus()
  }

  async function convert(saveAs = false) {
    if (!targets.length || starting) return
    const jobs = targets.map(({ file, settings }) => ({ fileId: file.id, settings }))
    const api = window.convertEverything
    setStarting(true)
    if (saveAs && jobs.length === 1) await perform(() => api.saveJobAs(jobs[0]))
    else if (!saveAs && folder) await perform(() => api.startJobs(folder.id, jobs))
    setStarting(false)
  }

  async function checkLibreOffice() {
    setOfficeCheck('checking')
    try {
      await window.convertEverything.refreshLibreOffice()
      setOfficeCheck('checked')
    } catch (problem) {
      setError(messageOf(problem))
      setOfficeCheck('idle')
    }
  }

  function openPdfEditor(fileId?: string) {
    setPdfEntry(current => !fileId && current ? current : { fileId: fileId ?? null, revision: (current?.revision ?? 0) + 1 })
    setTab('pdf')
    window.scrollTo({ top: 0 })
  }

  return <div className="app"
    onDragEnter={event => {
      event.preventDefault()
      if (event.dataTransfer.types.includes('Files')) { dragDepth.current++; setDragging(true) }
    }}
    onDragOver={event => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' }}
    onDragLeave={event => {
      event.preventDefault()
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (!dragDepth.current) setDragging(false)
    }}
    onDrop={event => {
      event.preventDefault()
      dragDepth.current = 0
      setDragging(false)
      void add(Array.from(event.dataTransfer.files))
    }}>
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand"><BrandMark /><span>Convert Everything</span></div>
        <nav className="workspace-tabs" aria-label="Workspace">
          <button type="button" aria-current={tab === 'converter' ? 'page' : undefined}
            onClick={() => { setTab('converter'); window.scrollTo({ top: 0 }) }}><Icon name="swap" size={17}/>Converter</button>
          <button type="button" aria-current={tab === 'pdf' ? 'page' : undefined}
            onClick={() => openPdfEditor()}><Icon name="file" size={17}/>PDF editor</button>
          <button type="button" aria-current={tab === 'youtube' ? 'page' : undefined}
            onClick={() => { setTab('youtube'); window.scrollTo({ top: 0 }) }}><Icon name="video" size={17}/>YouTube</button>
        </nav>
        <div className="local-badge"><span className="online-dot" />{tab === 'youtube' ? 'Online downloads' : 'Local processing'}</div>
      </div>
    </header>
    <AppUpdateBar busy={snapshot.files.some(isBusy) || adding || starting}/>
    <main className="workspace" hidden={tab !== 'converter'}>
      <header className="intro">
        <h1>File converter<span aria-hidden="true">.</span></h1>
        <p>Convert images, audio, video, and documents on your device.</p>
      </header>
      {error && <div className="error-banner" role="alert"><Icon name="alert"/><span>{error}</span><button className="icon-button" onClick={() => setError('')} aria-label="Dismiss message"><Icon name="close" size={16}/></button></div>}
      <div className="columns">
        <div className="files-column">
          <section aria-label="Add files" className={`dropzone${dragging ? ' dragging' : ''}`}>
            <div className="drop-inset" aria-hidden="true" />
            <div className="drop-content">
              <div className="format-tags" aria-label="Supported inputs">{SOURCE_FORMATS.map(format => <span key={format}>{FORMAT_LABELS[format]}</span>)}</div>
              <h2>{dragging ? 'Release to add files' : 'Drop files here'}</h2>
              <p>or pick them from your computer.</p>
              <div className="source-actions">
                <button className="browse-button" disabled={adding} onClick={() => void add()}><Icon name="add" size={17}/>{adding ? 'Adding files…' : 'Browse files'}</button>
                <FolderImport disabled={adding} onError={setError}/>
              </div>
            </div>
            <FormatArt />
          </section>

          <section className="queue-section" aria-labelledby="queue-heading">
            <div className="queue-heading">
              <div><h2 id="queue-heading">File queue</h2><span className="queue-count" aria-label={`${files.length} files`}>{files.length}</span></div>
              {files.length > 0 && <button type="button" className="quiet-button" disabled={!removable.length} title={activeCount ? 'Remove files that are not queued or converting' : 'Remove all files from the list'} onClick={() => void remove(removable)}>{activeCount ? 'Clear inactive' : 'Clear all'}</button>}
            </div>
            {!files.length ? <div className="empty-queue">
              <div className="empty-icon"><svg viewBox="0 0 36 36" fill="none" aria-hidden="true"><rect x="5.7" y="7.5" width="20" height="20" rx="3" transform="rotate(-9 5.7 7.5)" fill="#EEECF4" stroke="#A29BB4" strokeWidth="1.3"/><rect x="10" y="9" width="20" height="20" rx="3" fill="#FCFBFE" stroke="#78718C" strokeWidth="1.4"/><path d="M14 15h12m-12 5h9m-9 4h6" stroke="#9286AA" strokeWidth="1.4" strokeLinecap="round"/></svg></div>
              <h3>No files in the queue</h3><p>Add files above to get started.</p>
            </div> : <ul className="queue-list">
              {rows.map(({ file: item, outputs, settings: current, valid: validPair }) => {
                const busy = isBusy(item)
                const pdf = item.format === 'pdf'
                const editable = !pdf && !busy && item.status !== 'invalid'
                const document = isDocumentFormat(item.format)
                const media = item.format !== null && !isImageFormat(item.format) && !document && !pdf
                const badge = !item.format ? 'alert' : document || pdf ? 'file' : !media ? 'photo' : item.format === 'mp4' ? 'video' : 'audio'
                const missingOffice = document && item.status === 'ready' && !snapshot.libreOfficeAvailable
                const duration = typeof item.duration === 'number' && item.duration > 0 ? formatDuration(item.duration) : undefined
                const progress = item.progress ?? (duration ? 0 : undefined)
                const pageCount = item.pageCount && `${item.pageCount} ${item.pageCount === 1 ? 'page' : 'pages'}`
                const saved = item.outputName && `Saved as ${item.outputName}`
                const savings = item.status === 'done' && compressionSavings(item.size, item.sourceSize)
                return <li className={`file-row${item.id === selected?.id ? ' selected' : ''}`} key={item.id}>
                  <div className={`file-badge format-${item.format ?? 'unknown'}`} aria-hidden="true"><Icon name={badge} size={20}/></div>
                  <div className="file-details">
                    <strong title={item.name}>{item.name}</strong>
                    <span>{[item.pdfOperation ? PDF_OPERATION_LABELS[item.pdfOperation] : item.format && FORMAT_LABELS[item.format],
                      item.width && item.height && `${item.width} × ${item.height}`, duration, pageCount, item.size > 0 && formatSize(item.size), savings].filter(Boolean).join(' · ')}</span>
                  </div>
                  {pdf && !item.pdfOperation && <button className="link-button pdf-edit-link" aria-label={`Edit PDF ${item.name}`}
                    onClick={() => openPdfEditor(item.id)}>Edit PDF</button>}
                  {editable && <div className="row-select-wrap"><select aria-label={`Output format for ${item.name}`} value={validPair ? current.format : ''} onChange={event => updateSettings({ format: event.target.value as OutputFormat }, item.id)}>
                    {!validPair && <option value="" disabled>Choose format</option>}
                    {outputs.map(output => <option key={output} value={output}>{output === 'mp3' && item.format === 'mp4' ? 'MP3 · extract audio' : FORMAT_LABELS[output]}</option>)}
                  </select><Icon name="chevron" size={14}/></div>}
                  <span className={`status status-${missingOffice ? 'dependency' : item.status}`}><i/>{missingOffice ? 'Needs LibreOffice' : statusLabels[item.status]}</span>
                  <div className="row-actions">
                    {item.status === 'done' && <button className="icon-button" title="Show output in File Explorer" aria-label={`Show output for ${item.name} in File Explorer`} onClick={() => void perform(() => window.convertEverything.revealFile(item.id))}><Icon name="open" size={16}/></button>}
                    {editable && <button className="icon-button" aria-label={`Settings for ${item.name}`} title="File settings" onClick={event => edit(item, event.currentTarget)}><Icon name="options" size={16}/></button>}
                    {busy ? <button className="icon-button" title="Cancel conversion" aria-label={`Cancel ${item.name}`} onClick={() => void perform(() => window.convertEverything.cancelJob(item.id))}><Icon name="stop" size={15}/></button> : <button className="icon-button" title="Remove file" aria-label={`Remove ${item.name}`} onClick={() => void remove([item])}><Icon name="close" size={15}/></button>}
                  </div>
                  {media && item.status === 'running' && <div className="file-progress">
                    <progress aria-label={`Conversion progress for ${item.name}`} max={100} value={progress} />
                    {progress !== undefined && <span aria-hidden="true">{progress}%</span>}
                  </div>}
                  {(item.error || saved || (!pdf && item.status === 'ready' && !validPair)) && <p className={`file-note${item.error ? ' problem' : ''}`}>{item.error || saved || 'Choose a different output format for this file.'}</p>}
                </li>
              })}
            </ul>}
            <span className="sr-only" role="status">{files.length} files. {activeCount} active. {files.filter(item => item.status === 'done').length} completed.</span>
          </section>
        </div>

        <aside className="settings" aria-labelledby="settings-heading">
          <header className="settings-title"><div className="settings-symbol"><Icon name="options" size={18}/></div><h2 id="settings-heading" tabIndex={-1} ref={settingsHeading}>{selected ? 'File settings' : 'Output settings'}</h2></header>
          {selected && <div className="file-context"><button className="back-button" onClick={showBatch}><Icon name="back" size={13}/>Batch settings</button><strong title={selected.name}>{selected.name}</strong>{overrides[selected.id] && !selectedBusy && <button className="link-button" onClick={() => resetOverrides([selected.id])}>Use batch defaults</button>}</div>}
          <div className="settings-body">
            <div className="field">
              <label htmlFor="output-format">Output format</label>
              <div className="select-wrap"><select id="output-format" disabled={selectedBusy} value={panelFormat ?? ''} onChange={event => updateSettings({ format: event.target.value as OutputFormat }, selected?.id)}>
                {!panelFormat && <option value="" disabled>{variedProfiles ? 'Per-file profiles' : 'Choose a format'}</option>}
                {choices.map(format => <option key={format} value={format}>{format === 'mp3' && extractAudio ? 'MP3 · extract audio' : FORMAT_LABELS[format]}</option>)}
              </select><Icon name="chevron" size={16}/></div>
              {variedProfiles && <p className="field-note">Each file uses the output shown in the queue.</p>}
            </div>
            {profile && <div className="field profile-field"><span className="field-label">Conversion profile</span><p>{profile}</p></div>}
            {needsOffice && <section className="office-notice" aria-label="LibreOffice setup">
              <h3><Icon name="alert" size={15}/>LibreOffice is required for PDF export</h3>
              <p>Install LibreOffice on this computer, then check again to enable document conversion.</p>
              <div className="office-actions">
                <button className="link-button" onClick={() => void perform(() => window.convertEverything.openLibreOfficeDownload())}>Download LibreOffice<Icon name="open" size={12}/></button>
                <button className="link-button" disabled={officeCheck === 'checking'} onClick={() => void checkLibreOffice()}>{officeCheck === 'checking' ? 'Checking…' : 'Check again'}</button>
              </div>
              {officeCheck === 'checked' && <p role="status">LibreOffice still hasn’t been detected.</p>}
            </section>}
            {(panelFormat === 'jpeg' || panelFormat === 'webp') && <div className="field quality-field">
              <div className="field-heading"><label htmlFor="quality">Image quality</label><output htmlFor="quality" className="quality-readout">{settings.quality}%</output></div>
              <input id="quality" type="range" min="1" max="100" disabled={selectedBusy} value={settings.quality} style={{ background: `linear-gradient(to right, var(--purple) ${settings.quality - 1}%, #E7E5EE ${settings.quality - 1}%)` }} onChange={event => updateSettings({ quality: Number(event.target.value) }, selected?.id)} />
              <div className="range-ends"><span>Smaller file</span><span>Higher quality</span></div>
            </div>}
            {panelFormat === 'jpeg' && <div className="field">
              <label htmlFor="background">JPEG background</label>
              <div className="color-wrap"><span className="color-swatch" style={{ backgroundColor: settings.background }}/><span className="color-value">{settings.background.toUpperCase()}</span><Icon name="chevron" size={15}/><input id="background" type="color" disabled={selectedBusy} title="Choose a background for transparent areas" value={settings.background} onChange={event => updateSettings({ background: event.target.value }, selected?.id)}/></div>
              <p className="field-note">Fills transparent areas in your image.</p>
            </div>}
          </div>
          <div className="destination">
            <span className="field-label" id="folder-label">Output folder</span>
            <button className="folder-button" aria-labelledby="folder-label folder-name" title={folder?.name || 'Choose output folder'} onClick={() => void perform(() => window.convertEverything.pickFolder())}><Icon name="folder" size={17}/><span id="folder-name">{folder?.name || 'Choose folder…'}</span><Icon name="chevron" size={14}/></button>
          </div>
          <div className="convert-area">
            <button className="convert-button" disabled={!canStart} onClick={() => void convert()}><Icon name="swap" size={18}/>{starting ? 'Starting…' : selected ? (selected.status === 'done' ? 'Convert again' : selected.status === 'failed' || selected.status === 'cancelled' ? 'Retry conversion' : 'Convert file') : targets.length ? `Convert ${targets.length} ${targets.length === 1 ? 'file' : 'files'}` : 'Convert files'}<Icon name="arrow" size={16}/></button>
            {targets.length === 1 && <button type="button" className="save-as-button" disabled={starting} onClick={() => void convert(true)}><Icon name="folder" size={16}/>Save as…</button>}
            {!folder && targets.length > 1 && <p className="conversion-note">Choose an output folder for the batch.</p>}
            {!selected && missingFormat && <p className="conversion-note">Choose an output for files marked “Choose format”.</p>}
          </div>
        </aside>
      </div>
      <footer className="workspace-footer"><span><Icon name="lock" size={13}/> Your original files stay untouched.</span></footer>
    </main>
    {pdfEntry && <div hidden={tab !== 'pdf'}>
      <PdfTools key={pdfEntry.revision} files={files} folder={folder} initialFile={pdfEntry.fileId}/>
    </div>}
    <div hidden={tab !== 'youtube'}>
      <YoutubeTools files={snapshot.files.filter(file => file.youtubeFormat)} folder={folder} available={snapshot.youtubeAvailable}/>
    </div>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
