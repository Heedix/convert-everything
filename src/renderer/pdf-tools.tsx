import { useEffect, useRef, useState } from 'react'
import { PDF_OPERATION_LABELS } from '../shared/contracts'
import type { FileItem, OutputFolder, PdfEditRequest, PdfOperation } from '../shared/contracts'
import { parsePdfPageRanges, pdfPageRanges, togglePdfPage } from '../shared/pdf-pages'
import type { PageRange } from '../shared/pdf-pages'
import { compressionSavings, formatSize } from './file-options'
import { PdfPreview } from './pdf-preview'
import { Icon } from './visuals'
import './pdf-workspace.css'

interface PdfToolsProps {
  files: FileItem[]
  folder: OutputFolder | null
  initialFile: string | null
}

const operations: { id: PdfOperation; label: string; icon: 'compress' | 'merge' | 'file' | 'cut' | 'retry' }[] = [
  { id: 'compress', label: 'Compress', icon: 'compress' },
  { id: 'merge', label: 'Merge', icon: 'merge' },
  { id: 'keep', label: 'Keep pages', icon: 'file' },
  { id: 'remove', label: 'Remove pages', icon: 'cut' },
  { id: 'rotate', label: 'Rotate pages', icon: 'retry' },
]

const statusLabels = { ready: 'Ready', invalid: 'Unsupported', queued: 'Queued', running: 'Editing', done: 'Saved', failed: 'Failed', cancelled: 'Cancelled' }
const pageLabel = (count: number) => count + (count === 1 ? ' page' : ' pages')

export function PdfTools({ files, folder, initialFile }: PdfToolsProps) {
  const [operation, setOperation] = useState<PdfOperation>('compress')
  const [selectedId, setSelectedId] = useState(initialFile ?? '')
  const [resultId, setResultId] = useState('')
  const [mergeOrder, setMergeOrder] = useState<string[]>([])
  const [compression, setCompression] = useState<'lossless' | 'images'>('lossless')
  const [pages, setPages] = useState('')
  const [angle, setAngle] = useState<90 | 180 | 270>(90)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const savedNotice = useRef<HTMLDivElement>(null)
  const pdfs = files.filter(file => file.format === 'pdf' && file.pageCount && !file.pdfOperation)
  const jobs = files.filter(file => file.pdfOperation).slice().reverse()
  const selected = pdfs.find(file => file.id === selectedId) ?? pdfs[0]
  const result = jobs.find(file => file.id === resultId && file.status === 'done')
  const latestSaved = jobs[0]?.status === 'done' ? jobs[0] : undefined
  const displayedResult = result ?? latestSaved
  const savings = displayedResult && compressionSavings(displayedResult.size, displayedResult.sourceSize)
  const preview = result ?? selected
  const orderedFiles = mergeOrder.map(id => pdfs.find(file => file.id === id)).filter(file => file !== undefined)
  const unselectedFiles = pdfs.filter(file => !mergeOrder.includes(file.id))
  const editsPages = operation === 'keep' || operation === 'remove' || operation === 'rotate'
  let selectedPages: PageRange[] = []
  if (editsPages && selected?.pageCount && pages.trim()) {
    try { selectedPages = parsePdfPageRanges(pages, selected.pageCount) } catch { /* Let the submit action explain invalid ranges. */ }
  }
  const pickedPages = selectedPages.reduce((count, range) => count + range.last - range.first + 1, 0)
  const canSave = !busy && (operation === 'merge' ? orderedFiles.length >= 2 : !!selected && (!editsPages || !!pages.trim()))

  useEffect(() => {
    if (latestSaved && savedNotice.current?.getClientRects().length) {
      savedNotice.current.scrollIntoView({ block: 'nearest' })
    }
  }, [latestSaved?.id])

  function selectPdf(id: string) {
    if (selected?.id !== id) setPages('')
    setSelectedId(id)
    setResultId('')
    setError('')
  }

  function chooseOperation(next: PdfOperation) {
    if (operation !== next) setPages('')
    setOperation(next)
    setError('')
    if (next === 'merge' && !mergeOrder.length) setMergeOrder(pdfs.slice(0, 50).map(file => file.id))
  }

  function move(id: string, offset: number) {
    setMergeOrder(current => {
      const next = [...current]
      const index = next.indexOf(id)
      const target = index + offset
      if (index < 0 || target < 0 || target >= next.length) return current
      const [moved] = next.splice(index, 1)
      next.splice(target, 0, moved)
      return next
    })
  }

  function report(problem: unknown) {
    const message = problem instanceof Error ? problem.message : 'The PDF edit could not be completed.'
    setError(message.replace(/^Error invoking remote method .*?: Error: /, ''))
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await action() }
    catch (problem) { report(problem) }
    finally { setBusy(false) }
  }

  function selectPage(page: number) {
    if (!selected?.pageCount) return
    try {
      setPages(togglePdfPage(pages, page, selected.pageCount))
      setError('')
    } catch (problem) { report(problem) }
  }

  function submit(saveAs = false) {
    if (!canSave || (!saveAs && !folder)) return
    void perform(async () => {
      let request: PdfEditRequest
      if (operation === 'merge') request = { operation, fileIds: orderedFiles.map(file => file.id) }
      else {
        if (!selected?.pageCount) return
        const fileId = selected.id
        if (editsPages) pdfPageRanges(pages, selected.pageCount, operation === 'remove')
        switch (operation) {
          case 'compress': request = { operation, fileId, compression }; break
          case 'rotate': request = { operation, fileId, pages, angle }; break
          case 'keep':
          case 'remove': request = { operation, fileId, pages }; break
        }
      }
      const api = window.convertEverything
      if (saveAs) await api.savePdfAs(request)
      else if (folder) await api.startPdfEdit(folder.id, request)
    })
  }

  const addPdfs = () => void perform(() => window.convertEverything.pickFiles(true))

  return <main className="workspace pdf-workspace">
    <header className="intro pdf-intro">
      <h1>PDF editor<span aria-hidden="true">.</span></h1>
      <p>Preview your pages, choose an edit, and save a new copy.</p>
    </header>
    {error && <div className="error-banner" role="alert"><Icon name="alert"/><span>{error}</span><button type="button" className="icon-button" aria-label="Dismiss message" onClick={() => setError('')}><Icon name="close" size={16}/></button></div>}
    <div className="pdf-workspace-grid">
      <aside className="pdf-card pdf-library" aria-labelledby="pdf-library-title">
        <header className="pdf-card-header"><div><h2 id="pdf-library-title">Your PDFs</h2><p>{pdfs.length} {pdfs.length === 1 ? 'document' : 'documents'}</p></div></header>
        <div className="pdf-library-body">
          <button type="button" className="pdf-add-button" disabled={busy} onClick={addPdfs}><Icon name="add" size={17}/>Add PDFs</button>
          {pdfs.length === 0 ? <p className="pdf-library-note">Add a PDF to see its pages here.</p> : <ul className="pdf-library-list">
            {pdfs.map(file => <li key={file.id}>
              <button type="button" className="pdf-library-file" aria-current={!result && selected?.id === file.id ? 'true' : undefined}
                onClick={() => selectPdf(file.id)}>
                <span className="pdf-library-icon"><Icon name="file" size={17}/></span>
                <span className="pdf-library-title"><strong title={file.name}>{file.name}</strong><small>{pageLabel(file.pageCount!)}</small></span>
              </button>
            </li>)}
          </ul>}
        </div>
      </aside>

      {preview ? <PdfPreview key={preview.id} file={preview} selectable={editsPages && !result} selection={selectedPages} onSelect={selectPage}/>
        : <section className="pdf-card pdf-preview pdf-empty-stage" aria-label="PDF page preview">
          <div className="pdf-preview-placeholder"><div className="pdf-empty-icon"><Icon name="file" size={40}/></div><h2>No PDF selected</h2><p>Browse for a PDF or drop one here to preview its pages.</p></div>
        </section>}

      <aside className="pdf-card pdf-settings" aria-label={result ? 'Edited PDF actions' : 'Edit PDF'}>
        {result ? <>
          <header className="pdf-card-header"><div><h2>Edited copy</h2><p>Saved in your output folder.</p></div></header>
          <div className="pdf-settings-body">
            <button type="button" className="pdf-add-button" onClick={() => void perform(() => window.convertEverything.revealFile(result.id))}><Icon name="open" size={16}/>Show in File Explorer</button>
            <button type="button" className="link-button" onClick={() => setResultId('')}>Back to source PDF</button>
          </div>
        </> : <>
          <header className="pdf-card-header"><div><h2>Edit PDF</h2><p>Choose an operation.</p></div></header>
          <div className="pdf-settings-body">
            <div className="pdf-operation-grid" role="group" aria-label="PDF operation">
              {operations.map(tool => <button type="button" key={tool.id} aria-pressed={operation === tool.id} disabled={busy}
                onClick={() => chooseOperation(tool.id)}><Icon name={tool.icon} size={16}/>{tool.label}</button>)}
            </div>
            {operation === 'merge' && <div className="field">
              <span className="field-label" id="pdf-order-label">Merge order</span>
              {orderedFiles.length > 0 && <ol className="pdf-order" aria-labelledby="pdf-order-label">
                {orderedFiles.map((file, index) => <li key={file.id}>
                  <span className="pdf-order-number" aria-hidden="true">{index + 1}</span><span className="pdf-order-name" title={file.name}>{file.name}</span>
                  <div className="pdf-order-actions">
                    <button type="button" className="icon-button" aria-label={'Move ' + file.name + ' up'} disabled={busy || index === 0} onClick={() => move(file.id, -1)}><Icon name="chevron" className="up-chevron" size={15}/></button>
                    <button type="button" className="icon-button" aria-label={'Move ' + file.name + ' down'} disabled={busy || index === orderedFiles.length - 1} onClick={() => move(file.id, 1)}><Icon name="chevron" size={15}/></button>
                    <button type="button" className="icon-button" aria-label={'Exclude ' + file.name + ' from merge'} disabled={busy} onClick={() => setMergeOrder(current => current.filter(id => id !== file.id))}><Icon name="close" size={15}/></button>
                  </div>
                </li>)}
              </ol>}
              {unselectedFiles.length > 0 && <div className="select-wrap"><select value="" aria-label="Add PDF to merge order" disabled={busy || orderedFiles.length >= 50}
                onChange={event => setMergeOrder([...orderedFiles.map(file => file.id), event.target.value])}>
                <option value="" disabled>Include a PDF…</option>
                {unselectedFiles.map(file => <option value={file.id} key={file.id}>{file.name}</option>)}
              </select><Icon name="chevron" size={15}/></div>}
              <p className="field-note">Choose at least two PDFs. Use the arrows to change their order.</p>
            </div>}
            {operation === 'compress' && <div className="field">
              <label htmlFor="pdf-compression">Compression mode</label>
              <div className="select-wrap"><select id="pdf-compression" value={compression} disabled={busy} onChange={event => setCompression(event.target.value as 'lossless' | 'images')}>
                <option value="lossless">Lossless</option><option value="images">Smaller images</option>
              </select><Icon name="chevron" size={15}/></div>
              <p className="field-note">{compression === 'lossless' ? 'Keeps image quality.' : 'Recompresses images and may reduce their quality.'}</p>
            </div>}
            {editsPages && <div className="field">
              <div className="field-heading">
                <label htmlFor="pdf-pages">{operation === 'keep' ? 'Pages to keep' : operation === 'remove' ? 'Pages to remove' : 'Pages to rotate'}</label>
                <span className="pdf-selected-count" aria-live="polite">{pickedPages} selected</span>
              </div>
              <input id="pdf-pages" className="pdf-page-input" type="text" placeholder="1-3, 5" maxLength={2000}
                value={pages} disabled={busy || !selected} aria-describedby="pdf-page-help" onChange={event => { setPages(event.target.value); setError('') }}/>
              <p id="pdf-page-help" className="field-note">{operation === 'keep' ? 'The new PDF follows the order shown here.' : 'Click thumbnails, or type page numbers and ranges.'}</p>
            </div>}
            {operation === 'rotate' && <div className="field">
              <label htmlFor="pdf-rotation">Rotation</label>
              <div className="select-wrap"><select id="pdf-rotation" value={angle} disabled={busy}
                onChange={event => setAngle(Number(event.target.value) as 90 | 180 | 270)}>
                <option value={90}>90° clockwise</option><option value={180}>180°</option><option value={270}>90° counterclockwise</option>
              </select><Icon name="chevron" size={15}/></div>
            </div>}
            <div className="field pdf-destination">
              <span className="field-label">Output folder</span>
              <button className="folder-button" title={folder?.name} aria-label="Choose PDF output folder" disabled={busy}
                onClick={() => void perform(() => window.convertEverything.pickFolder())}><Icon name="folder" size={16}/><span>{folder?.name ?? 'Choose folder…'}</span><Icon name="chevron" size={14}/></button>
            </div>
            <div className="save-actions">
              <button type="button" className="convert-button" onClick={() => submit()} disabled={!folder || !canSave}><Icon name="check" size={17}/>Save edited PDF<Icon name="arrow" size={15}/></button>
              <button type="button" className="save-as-button" onClick={() => submit(true)} disabled={!canSave}><Icon name="folder" size={16}/>Save as…</button>
            </div>
          </div>
        </>}
        <div aria-live="polite">
          {displayedResult && <div className="pdf-output-size" ref={savedNotice} role="group" aria-label="Saved PDF size">
            <div><span>Output size</span><strong title={displayedResult.size + ' bytes'}>{formatSize(displayedResult.size)}</strong></div>
            <p title={displayedResult.outputName ?? displayedResult.name}>{displayedResult.outputName ?? displayedResult.name}</p>
            {savings && <p>{savings}</p>}
          </div>}
        </div>
      </aside>
    </div>

    {jobs.length > 0 && <section className="pdf-card pdf-jobs" aria-labelledby="pdf-jobs-title">
      <header className="pdf-card-header"><div><h2 id="pdf-jobs-title">PDF results</h2></div></header>
      <ul className="pdf-jobs-list">
        {jobs.map(job => <li key={job.id}>
          <div>
            <strong>{job.outputName ?? job.name}</strong>
            {job.status === 'done' ? <p>
              {PDF_OPERATION_LABELS[job.pdfOperation!]}{job.pageCount && ' · ' + pageLabel(job.pageCount)}
              {' · '}<span title={job.size + ' bytes'}>{formatSize(job.size)}</span>
              {job.sourceSize && ' · ' + compressionSavings(job.size, job.sourceSize)}
            </p> : <p>{job.error ?? PDF_OPERATION_LABELS[job.pdfOperation!]}</p>}
            {job.status === 'done' && job.error && <p>{job.error}</p>}
          </div>
          <span className={'status status-' + job.status} role="status"><i/>{statusLabels[job.status]}</span>
          {job.status === 'done' && <div className="pdf-job-actions">
            <button type="button" className="link-button" aria-label={'Preview result ' + (job.outputName ?? job.name)} onClick={() => { setResultId(job.id); setError(''); window.scrollTo({ top: 0 }) }}>Preview</button>
            <button type="button" className="icon-button" aria-label={'Show output for ' + job.name + ' in File Explorer'} onClick={() => void perform(() => window.convertEverything.revealFile(job.id))}><Icon name="open" size={16}/></button>
          </div>}
          {(job.status === 'running' || job.status === 'queued') && <button type="button" className="link-button"
            aria-label={'Cancel ' + job.name} onClick={() => void perform(() => window.convertEverything.cancelJob(job.id))}>Cancel</button>}
        </li>)}
      </ul>
    </section>}
    <footer className="workspace-footer"><span><Icon name="lock" size={13}/> Each edit saves a new copy.</span><span className="version">Convert Everything v0.6.0</span></footer>
  </main>
}
