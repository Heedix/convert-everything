import { useEffect, useRef, useState } from 'react'
import type { FolderPreview } from '../shared/contracts'
import { Icon } from './visuals'

interface FolderImportProps {
  disabled: boolean
  onError: (message: string) => void
}

export function FolderImport({ disabled, onError }: FolderImportProps) {
  const [preview, setPreview] = useState<FolderPreview | null>(null)
  const [activity, setActivity] = useState<'choosing' | 'importing' | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  async function choose() {
    setActivity('choosing')
    onError('')
    try {
      setPreview(await window.convertEverything.chooseImportFolder())
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The folder could not be opened.')
    } finally {
      setActivity(null)
    }
  }

  function dismiss() {
    setPreview(null)
    trigger.current?.focus()
  }

  async function importPreview(previewId: string) {
    dismiss()
    setActivity('importing')
    try {
      await window.convertEverything.importFolder(previewId)
    } catch (problem) {
      onError(problem instanceof Error ? problem.message : 'The files could not be added.')
    } finally {
      setActivity(null)
    }
  }

  return <>
    <button className="import-folder-button" ref={trigger} disabled={disabled || activity !== null} onClick={() => void choose()}>
      <Icon name="folder" size={16}/>{activity === 'choosing' ? 'Opening folder…' : activity === 'importing' ? 'Adding folder…' : 'Import folder'}
    </button>
    {preview && <FolderPreviewDialog initialPreview={preview} onDismiss={dismiss} onImport={importPreview}/>}
  </>
}

interface FolderPreviewProps {
  initialPreview: FolderPreview
  onDismiss: () => void
  onImport: (previewId: string) => Promise<void>
}

function FolderPreviewDialog({ initialPreview, onDismiss, onImport }: FolderPreviewProps) {
  const [preview, setPreview] = useState(initialPreview)
  const [includeSubfolders, setIncludeSubfolders] = useState(initialPreview.includeSubfolders)
  const [scanning, setScanning] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const count = preview.files.length

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    title.current?.focus()
    return () => { element?.close() }
  }, [])

  function dismiss() {
    dialog.current?.close()
    onDismiss()
  }

  async function rescan(recursive: boolean) {
    setScanning(true)
    setIncludeSubfolders(recursive)
    setError('')
    try {
      setPreview(await window.convertEverything.previewImportFolder(preview.folderId, recursive))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'The folder could not be scanned.')
    } finally {
      setScanning(false)
    }
  }

  function confirmImport() {
    dialog.current?.close()
    void onImport(preview.previewId)
  }

  return <dialog ref={dialog} className="folder-preview" aria-labelledby="preview-title" aria-describedby="preview-location"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onDragEnter={event => event.stopPropagation()} onDragOver={event => { event.preventDefault(); event.stopPropagation() }}
    onDrop={event => { event.preventDefault(); event.stopPropagation() }}>
    <header className="preview-header">
      <span className="preview-symbol"><Icon name="folder" size={21}/></span>
      <div><h2 id="preview-title" ref={title} tabIndex={-1}>Folder preview</h2><p id="preview-location">{preview.name}</p></div>
    </header>
    <div className="preview-body">
      <label className="subfolder-option"><input type="checkbox" checked={includeSubfolders} disabled={scanning}
        onChange={event => void rescan(event.target.checked)}/>Include subfolders</label>
      <p className="preview-count" role="status">{scanning ? 'Scanning folder…' : error ? 'Preview unavailable' : `${count} ${count === 1 ? 'file' : 'files'} found`}</p>
      <div className="preview-results" role="region" aria-label="Folder contents" aria-busy={scanning} tabIndex={0}>
        {!scanning && !error && (count ? <ul aria-label="Files to import">{preview.files.map(path => <li key={path}><Icon name="file" size={15}/><span>{path}</span></li>)}</ul>
          : <p className="preview-empty">No files with supported extensions found here.</p>)}
      </div>
      {!scanning && !error && preview.skipped > 0 && <p className="preview-note">Skipped {preview.skipped} {preview.skipped === 1 ? 'entry' : 'entries'} due to access restrictions or links.</p>}
      {!scanning && !error && preview.incomplete && <p className="preview-note">The scan reached its limit. You can import the files listed here or choose a smaller folder.</p>}
      {error && <p className="preview-error" role="alert">{error}</p>}
    </div>
    <footer className="preview-actions">
      <button className="cancel-preview" onClick={dismiss}>Cancel</button>
      {error ? <button className="confirm-preview" onClick={() => void rescan(includeSubfolders)}>Scan again</button>
        : <button className="confirm-preview" disabled={scanning || !count} onClick={confirmImport}>
          <Icon name="add" size={16}/>{`Add ${count} ${count === 1 ? 'file' : 'files'} to queue`}
        </button>}
    </footer>
  </dialog>
}
