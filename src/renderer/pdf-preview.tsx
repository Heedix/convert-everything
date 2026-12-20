import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import type { FileItem } from '../shared/contracts'
import type { PageRange } from '../shared/pdf-pages'
import { formatSize } from './file-options'
import { Icon } from './visuals'

const stripLength = 6
const cssUnits = 96 / 72
const zoomSteps = [.125, .25, .5, .75, 1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8]
type Zoom = 'page' | 'width' | number
type Size = { width: number; height: number }

interface PageCanvasProps {
  document: PDFDocumentProxy
  page: number
  thumbnail?: boolean
  display?: Size
  renderSize?: number
  onPageSize?: (size: Size) => void
}

function PageCanvas({ document, page, thumbnail = false, display, renderSize = 180, onPageSize }: PageCanvasProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')

  useEffect(() => {
    const target = canvas.current
    if (!target) return
    let active = true
    let render: RenderTask | undefined
    document.getPage(page).then(async sheet => {
      if (!active) return
      const base = sheet.getViewport({ scale: 1 })
      if (!Number.isFinite(base.width) || !Number.isFinite(base.height) || base.width <= 0 || base.height <= 0) {
        throw new Error('Invalid PDF page dimensions.')
      }
      onPageSize?.({ width: base.width, height: base.height })
      const viewport = sheet.getViewport({ scale: renderSize / Math.max(base.width, base.height) })
      const bitmap = target.ownerDocument.createElement('canvas')
      bitmap.width = Math.max(1, Math.ceil(viewport.width))
      bitmap.height = Math.max(1, Math.ceil(viewport.height))
      render = sheet.render({ canvas: bitmap, viewport, background: '#ffffff' })
      await render.promise
      if (active) {
        target.width = bitmap.width
        target.height = bitmap.height
        target.getContext('2d')!.drawImage(bitmap, 0, 0)
        setStatus('ready')
      }
    }).catch(() => { if (active) setStatus('error') })
    return () => { active = false; render?.cancel() }
  }, [document, page, renderSize, onPageSize])

  const visible = status === 'ready' && (thumbnail || !!display)
  return <>
    {status === 'loading' && (thumbnail ? <Icon name="file" size={20}/> : <span className="pdf-preview-caption">Rendering page…</span>)}
    {status === 'error' && <span className="pdf-preview-caption">{thumbnail ? 'Preview unavailable' : 'This page could not be rendered.'}</span>}
    <canvas ref={canvas} hidden={!visible} style={display} data-rendered={visible}
      aria-hidden={thumbnail || !visible} role={thumbnail ? undefined : 'img'}
      aria-label={thumbnail ? undefined : `Preview of page ${page}`}/>
  </>
}

interface PdfPreviewProps {
  file: FileItem
  selectable: boolean
  selection: PageRange[]
  onSelect: (page: number) => void
}

export function PdfPreview({ file, selectable, selection, onSelect }: PdfPreviewProps) {
  const [document, setDocument] = useState<PDFDocumentProxy>()
  const [error, setError] = useState('')
  const [page, setPage] = useState(1)
  const [stripStart, setStripStart] = useState(1)
  const [zoom, setZoom] = useState<Zoom>('page')
  const [pageSize, setPageSize] = useState<Size>()
  const [stageSize, setStageSize] = useState<Size>()
  const stage = useRef<HTMLDivElement>(null)
  const zoomCenter = useRef<{ x: number; y: number } | null>(null)
  const pageCount = document?.numPages ?? file.pageCount ?? 1
  const visiblePages = Array.from({ length: Math.min(stripLength, pageCount - stripStart + 1) }, (_, index) => stripStart + index)
  const maxScale = pageSize ? 24_000 / Math.max(pageSize.width, pageSize.height) : 0
  let scale = 0
  if (pageSize && stageSize) {
    const fitWidth = stageSize.width / pageSize.width
    scale = Math.min(maxScale, zoom === 'page' ? Math.min(fitWidth, stageSize.height / pageSize.height)
      : zoom === 'width' ? fitWidth : zoom * cssUnits)
  }
  const display = pageSize && scale ? {
    width: Math.max(1, Math.floor(pageSize.width * scale)), height: Math.max(1, Math.floor(pageSize.height * scale)),
  } : undefined
  const longestSide = display ? Math.max(display.width, display.height) : 0
  const renderSize = Math.min(3072, Math.max(1280, Math.ceil(longestSide * window.devicePixelRatio / 256) * 256))
  const effectiveZoom = scale / cssUnits
  const zoomOut = zoomSteps.filter(step => step < effectiveZoom - .002).at(-1)
  const zoomIn = zoomSteps.find(step => step > effectiveZoom + .002)
  const canZoomIn = zoomIn !== undefined && scale < maxScale - .002

  useLayoutEffect(() => {
    const viewport = stage.current
    if (!viewport) return
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) setStageSize({ width, height })
    })
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const viewport = stage.current
    const anchor = zoomCenter.current
    if (!viewport || !anchor || !display) return
    const canvas = viewport.querySelector('canvas[data-rendered=true]')
    if (!canvas) return
    const view = viewport.getBoundingClientRect()
    const bounds = canvas.getBoundingClientRect()
    viewport.scrollBy(bounds.x + bounds.width * anchor.x - view.x - viewport.clientWidth / 2,
      bounds.y + bounds.height * anchor.y - view.y - viewport.clientHeight / 2)
    zoomCenter.current = null
  }, [zoom, display?.width, display?.height])

  useEffect(() => {
    let stopped = false
    let destroy: (() => void) | undefined
    async function load() {
      try {
        const [bytes, module] = await Promise.all([
          window.convertEverything.readPdfPreview(file.id), import('./pdf-rendering')
        ])
        if (stopped) return
        const preview = module.renderPdfDocument(bytes)
        destroy = preview.destroy
        const loaded = await preview.promise
        if (!stopped) {
          if (file.pageCount && loaded.numPages !== file.pageCount) {
            throw new Error('The PDF page count changed. Remove it from the queue and add it again.')
          }
          setDocument(loaded)
        }
      } catch (problem) {
        if (!stopped) setError(problem instanceof Error
          ? problem.message.replace(/^Error invoking remote method .*?: Error: /, '')
          : 'Unable to display this PDF.')
      }
    }
    void load()
    return () => { stopped = true; destroy?.() }
  }, [file.id, file.pageCount])

  function show(next: number) {
    if (next !== page) {
      setPageSize(undefined)
      zoomCenter.current = null
      stage.current?.scrollTo(0, 0)
    }
    setPage(next)
    setStripStart(Math.floor((next - 1) / stripLength) * stripLength + 1)
  }

  function changeZoom(next: Zoom) {
    if (next === zoom) return
    const viewport = stage.current
    const canvas = viewport?.querySelector('canvas[data-rendered=true]')
    if (viewport && canvas) {
      const view = viewport.getBoundingClientRect()
      const bounds = canvas.getBoundingClientRect()
      zoomCenter.current = {
        x: (view.x + viewport.clientWidth / 2 - bounds.x) / bounds.width,
        y: (view.y + viewport.clientHeight / 2 - bounds.y) / bounds.height,
      }
    }
    setZoom(next)
  }

  return <section className="pdf-card pdf-preview" aria-label="PDF page preview">
    <header className="pdf-card-header pdf-preview-header">
      <div>
        <h2 title={file.outputName ?? file.name}>{file.outputName ?? file.name}</h2>
        <p>{file.pdfOperation ? 'Edited copy' : 'Source PDF'} · {pageCount} {pageCount === 1 ? 'page' : 'pages'}
          {' · '}<span title={file.size + ' bytes'}>{formatSize(file.size)}</span>
        </p>
      </div>
      <div className="pdf-page-navigation">
        <button type="button" className="icon-button" aria-label="Previous page" disabled={page === 1} onClick={() => show(page - 1)}><Icon name="back" size={15}/></button>
        <span aria-live="polite">{page} / {pageCount}</span>
        <button type="button" className="icon-button" aria-label="Next page" disabled={page === pageCount} onClick={() => show(page + 1)}><Icon name="back" className="pdf-next-arrow" size={15}/></button>
      </div>
    </header>
    <div className="pdf-zoom" role="group" aria-label="PDF zoom">
      <div className="pdf-zoom-buttons">
        <button type="button" className="icon-button" aria-label="Zoom out" title="Zoom out"
          disabled={!display || zoomOut === undefined} onClick={() => zoomOut !== undefined && changeZoom(zoomOut)}><Icon name="minus" size={16}/></button>
        <output aria-label="PDF magnification">{scale ? Math.round(effectiveZoom * 100) + '%' : '–'}</output>
        <button type="button" className="icon-button" aria-label="Zoom in" title="Zoom in"
          disabled={!display || !canZoomIn} onClick={() => zoomIn !== undefined && changeZoom(zoomIn)}><Icon name="add" size={16}/></button>
      </div>
      <div className="pdf-zoom-buttons">
        <button type="button" className="pdf-fit-button" aria-pressed={zoom === 'page'} disabled={!display} onClick={() => changeZoom('page')}>Fit page</button>
        <button type="button" className="pdf-fit-button" aria-pressed={zoom === 'width'} disabled={!display} onClick={() => changeZoom('width')}>Fit width</button>
      </div>
    </div>
    <div className="pdf-preview-stage" ref={stage} role="region" aria-label="PDF page viewport" tabIndex={0}>
      <div className="pdf-page-surface">
        {document ? <PageCanvas key={page} document={document} page={page} display={display} renderSize={renderSize} onPageSize={setPageSize}/>
          : <div className="pdf-preview-placeholder" role="status">
            <Icon name="file" size={30}/><p>{error || 'Loading PDF preview…'}</p>
          </div>}
      </div>
    </div>
    <div className="pdf-pages-strip">
      <div className="pdf-strip-heading"><strong>Pages</strong><span>{selectable ? 'Click thumbnails to select pages' : 'Click to preview a page'}</span></div>
      <div className="pdf-thumbnail-list" aria-label="Page thumbnails">
        {visiblePages.map(number => {
          const checked = selectable && selection.some(range => number >= range.first && number <= range.last)
          return <button type="button" key={number} aria-label={`Page ${number}`} aria-pressed={selectable ? checked : undefined}
            aria-current={page === number ? 'page' : undefined} className={`pdf-thumbnail${page === number ? ' current' : ''}${checked ? ' checked' : ''}`}
            onClick={() => { show(number); if (selectable) onSelect(number) }}>
            <span className="pdf-thumbnail-image">{document ? <PageCanvas document={document} page={number} thumbnail/> : <Icon name="file" size={20}/>}</span>
            <span>{number}{checked && <Icon name="check" size={12}/>}</span>
          </button>
        })}
      </div>
    </div>
  </section>
}
