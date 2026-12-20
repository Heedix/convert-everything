import { randomUUID } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, normalize } from 'node:path'
import { createTemporaryOutput, discardTemporaryOutput, outputFileName, publishOutput, publishOutputAt, withOutputExtension } from '../engine/output'
import { imageFormatFromHeader } from '../engine/image-signature'
import { encodeMedia, inspectMedia, type MediaTools } from '../engine/media'
import { encodeDocument, findLibreOffice, inspectDocument } from '../engine/document'
import { editPdf, inspectPdf } from '../engine/pdf'
import { downloadYoutube, findYoutubeTools, missingYoutube, youtubeVideoURL, type YoutubeTools } from '../engine/youtube'
import {
  isDocumentFormat, isImageFormat, supportsPair, validSettings, type ConversionSettings, type FileItem, type FileStatus, type JobRequest,
  type OutputFolder, type OutputFormat, type PdfEditRequest, type Snapshot, type YoutubeFormat,
} from '../shared/contracts'
import { pdfPageRanges } from '../shared/pdf-pages'
import { runWorker } from './run-worker'
import { assertFolderFile } from './folder-import'

interface SelectedFile {
  path: string
  item: FileItem
  media?: Awaited<ReturnType<typeof inspectMedia>>
  output?: string
  sourceRoot?: string
}

type ConversionJob = { kind: 'conversion'; file: SelectedFile; settings: ConversionSettings }
type PdfJob = { kind: 'pdf'; file: SelectedFile; request: PdfEditRequest; sources: SelectedFile[] }
type YoutubeJob = { kind: 'youtube'; file: SelectedFile; url: string; format: YoutubeFormat; tools: YoutubeTools }
type PendingJob = (ConversionJob | PdfJob | YoutubeJob) & { folder: string; outputPath?: string }
type ChooseSavePath = (defaultPath: string, format: OutputFormat) => Promise<string | undefined>

const pdfFileSuffix = { compress: 'compressed', keep: 'pages', remove: 'trimmed', rotate: 'rotated' }

function errorMessage(error: unknown): string {
  switch ((error as NodeJS.ErrnoException | null)?.code) {
    case 'EPERM':
    case 'EACCES': return 'Access was denied. Check file and folder permissions.'
    case 'ENOSPC': return 'The output folder is out of disk space.'
    case 'ENOENT': return 'The file or output folder could no longer be found.'
    case 'ENOTDIR': return 'The selected output location is not a folder.'
    case 'EISDIR': return 'Choose a file instead of a folder.'
    default: return error instanceof Error ? error.message : 'The operation could not be completed.'
  }
}

const missingOffice = 'Install LibreOffice to convert documents to PDF, then check again.'

async function fileKind(path: string): Promise<'image' | 'document' | 'media' | 'pdf'> {
  const handle = await open(path, 'r')
  try {
    if (!(await handle.stat()).isFile()) throw new Error('Choose a file to convert.')
    const header = Buffer.alloc(1024)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (imageFormatFromHeader(header.subarray(0, bytesRead))) return 'image'
    if (header.subarray(0, bytesRead).includes('%PDF-')) return 'pdf'
    if (bytesRead >= 4) {
      const signature = header.readUInt32LE(0)
      if (signature === 0x04034b50 || signature === 0x06054b50 || signature === 0x08074b50) return 'document'
    }
    return 'media'
  } finally {
    await handle.close()
  }
}

export class Workspace {
  private files = new Map<string, SelectedFile>()
  private paths = new Set<string>()
  private folder: OutputFolder | null = null
  private waiting: PendingJob[] = []
  private active?: { file: SelectedFile; controller: AbortController; publishing: boolean }
  private draining?: Promise<void>
  private imports: Promise<void> = Promise.resolve()
  private lifetime = new AbortController()

  private checkingOffice?: Promise<void>
  private youtubeTools: YoutubeTools | null = null

  constructor(private preferences: ConversionSettings, private notify: () => void, private mediaTools: MediaTools,
    private soffice: string | null = null, private qpdf = '', private youtubeDirectory = '') {}

  snapshot(): Snapshot {
    return {
      files: Array.from(this.files.values(), ({ item }) => ({ ...item })),
      folder: this.folder && { ...this.folder },
      preferences: { ...this.preferences },
      libreOfficeAvailable: this.soffice !== null,
      youtubeAvailable: this.youtubeTools !== null,
    }
  }

  setPreferences(settings: ConversionSettings) {
    this.preferences = settings
    this.notify()
  }

  selectFolder(path: string) {
    this.folder = { id: randomUUID(), name: path }
    this.notify()
  }

  refreshLibreOffice(): Promise<void> {
    this.checkingOffice ??= findLibreOffice().then(path => {
      this.soffice = path
      this.notify()
    }).finally(() => { this.checkingOffice = undefined })
    return this.checkingOffice
  }

  async refreshYoutube() {
    this.youtubeTools = await findYoutubeTools(this.youtubeDirectory)
    this.notify()
  }

  startYoutube(folderId: string, value: unknown, format: unknown) {
    this.lifetime.signal.throwIfAborted()
    const folder = this.folder
    if (!folder || folder.id !== folderId) throw new Error('Choose an output folder first.')
    if (format !== 'mp3' && format !== 'mp4') throw new Error('Choose MP3 or MP4.')
    const url = youtubeVideoURL(value)
    if (!this.youtubeTools) throw new Error(missingYoutube)
    const item: FileItem = {
      id: randomUUID(), name: url, format: null, width: null, height: null, size: 0, status: 'queued',
      youtubeFormat: format,
    }
    const file = { path: '', item }
    this.files.set(item.id, file)
    this.waiting.push({ kind: 'youtube', file, url, format, tools: this.youtubeTools, folder: folder.name })
    this.runQueue()
  }

  private async inspect(path: string) {
    const signal = this.lifetime.signal
    switch (await fileKind(path)) {
      case 'image': return runWorker({ operation: 'inspect', input: path }, signal)
      case 'document': return inspectDocument(path, signal)
      case 'pdf': return inspectPdf(path, this.qpdf, signal)
      case 'media': return inspectMedia(path, this.mediaTools, signal)
    }
  }

  importFiles(paths: string[], sourceRoot?: string): Promise<void> {
    const next = this.imports.then(async () => {
      for (const path of paths) {
        this.lifetime.signal.throwIfAborted()
        const key = this.pathKey(path)
        if (this.paths.has(key)) continue
        const item: FileItem = {
          id: randomUUID(), name: basename(path), format: null, width: null, height: null,
          size: 0, status: 'ready',
        }
        const file: SelectedFile = { path, item, sourceRoot }
        try {
          if (sourceRoot) await assertFolderFile(sourceRoot, path)
          const info = await this.inspect(path)
          Object.assign(item, { format: info.format, width: info.width, height: info.height, size: info.size })
          if ('pageCount' in info) item.pageCount = info.pageCount
          if ('duration' in info) {
            file.media = info
            Object.assign(item, { duration: info.duration, hasAudio: info.hasAudio, hasVideo: info.hasVideo })
          }
        } catch (error) {
          this.lifetime.signal.throwIfAborted()
          item.status = 'invalid'
          item.error = errorMessage(error)
          if (!sourceRoot) item.size = await stat(path).then(info => info.isFile() ? info.size : 0, () => 0)
        }
        this.paths.add(key)
        this.files.set(item.id, file)
        this.notify()
      }
    })
    this.imports = next.catch(() => {})
    return next
  }

  start(folderId: string, requests: JobRequest[]) {
    this.lifetime.signal.throwIfAborted()
    const folder = this.folder
    if (!folder || folder.id !== folderId) throw new Error('Choose an output folder first.')
    if (!Array.isArray(requests) || !requests.length) throw new Error('Select at least one file.')
    const seen = new Set<string>()
    // Validate the entire batch before changing queue state.
    const jobs = requests.map(request => {
      const job = this.prepareConversion(request)
      if (seen.has(request.fileId)) throw new Error('The selected files have changed.')
      seen.add(request.fileId)
      return { ...job, folder: folder.name }
    })
    this.enqueueConversions(jobs)
  }

  async saveJobAs(request: JobRequest, choose: ChooseSavePath) {
    this.lifetime.signal.throwIfAborted()
    const { file, settings } = this.prepareConversion(request)
    const name = outputFileName(file.path, settings.format)
    const chosen = await choose(join(this.folder?.name ?? dirname(file.path), name), settings.format)
    if (!chosen) return
    this.lifetime.signal.throwIfAborted()
    const outputPath = withOutputExtension(chosen, settings.format)
    this.enqueueConversions([{ ...this.prepareConversion(request), folder: dirname(outputPath), outputPath }])
  }

  private prepareConversion(request: JobRequest): ConversionJob {
    const file = this.files.get(request?.fileId)
    if (!file || !file.item.format) throw new Error('The selected files have changed.')
    if (file.item.status === 'running' || file.item.status === 'queued') throw new Error('This file is already queued.')
    if (!validSettings(request.settings) || !supportsPair(file.item.format, request.settings.format, file.media)) {
      throw new Error('The output format or conversion settings are unsupported.')
    }
    if (request.settings.format === 'pdf' && !this.soffice) throw new Error(missingOffice)
    return { kind: 'conversion', file, settings: { ...request.settings } }
  }

  private enqueueConversions(jobs: (PendingJob & ConversionJob)[]) {
    for (const job of jobs) {
      delete job.file.output
      delete job.file.item.outputName
      delete job.file.item.error
      delete job.file.item.progress
      job.file.item.status = 'queued'
      this.waiting.push(job)
    }
    this.runQueue()
  }

  startPdfEdit(folderId: string, value: unknown) {
    this.lifetime.signal.throwIfAborted()
    const folder = this.folder
    if (!folder || folder.id !== folderId) throw new Error('Choose an output folder first.')
    this.enqueuePdf({ ...this.preparePdfJob(value), folder: folder.name })
  }

  async savePdfAs(request: unknown, choose: ChooseSavePath) {
    this.lifetime.signal.throwIfAborted()
    const job = this.preparePdfJob(request)
    const suggestedFolder = this.folder?.name ?? dirname(job.sources[0].path)
    const chosen = await choose(join(suggestedFolder, job.file.item.name), 'pdf')
    if (!chosen) return
    this.lifetime.signal.throwIfAborted()
    const outputPath = withOutputExtension(chosen, 'pdf')
    const validated = this.preparePdfJob(request)
    validated.file.item.name = basename(outputPath)
    this.enqueuePdf({ ...validated, folder: dirname(outputPath), outputPath })
  }

  private preparePdfJob(value: unknown): PdfJob {
    if (!value || typeof value !== 'object') throw new Error('Choose a PDF operation.')
    const request = value as PdfEditRequest
    const ids = request.operation === 'merge' ? request.fileIds : [request.fileId]
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(id => typeof id === 'string') ||
      new Set(ids).size !== ids.length || (request.operation === 'merge' && ids.length < 2)) {
      throw new Error('Select between 2 and 50 different PDFs to merge.')
    }

    const sources = ids.map(id => {
      const source = this.files.get(id)
      if (!source || source.item.format !== 'pdf' || source.item.pdfOperation || !source.item.pageCount) {
        throw new Error('Select a PDF from the file queue.')
      }
      return source
    })
    const source = sources[0].item
    switch (request.operation) {
      case 'compress':
        if (request.compression !== 'lossless' && request.compression !== 'images') throw new Error('Choose a compression mode.')
        break
      case 'rotate':
        if (![90, 180, 270].includes(request.angle)) throw new Error('Choose a supported rotation angle.')
        pdfPageRanges(request.pages, source.pageCount!)
        break
      case 'keep':
      case 'remove':
        pdfPageRanges(request.pages, source.pageCount!, request.operation === 'remove')
        break
      case 'merge':
        break
      default:
        throw new Error('Choose a PDF operation.')
    }

    const stem = basename(source.name, extname(source.name))
    const name = request.operation === 'merge' ? 'Merged.pdf' : `${stem} (${pdfFileSuffix[request.operation]}).pdf`
    const item: FileItem = {
      id: randomUUID(), name, format: 'pdf', width: null, height: null, size: 0, status: 'queued',
      pdfOperation: request.operation,
    }
    return { kind: 'pdf', file: { path: '', item }, request, sources }
  }

  private enqueuePdf(job: PendingJob & PdfJob) {
    this.files.set(job.file.item.id, job.file)
    this.waiting.push(job)
    this.runQueue()
  }

  private runQueue() {
    this.notify()
    this.draining ??= this.drain().finally(() => { this.draining = undefined })
  }

  cancel(fileId: string) {
    const file = this.files.get(fileId)
    if (!file) throw new Error('This file is no longer in the queue.')
    if (file.item.status === 'queued') {
      this.waiting = this.waiting.filter(job => job.file !== file)
      file.item.status = 'cancelled'
      this.notify()
    } else if (this.active?.file === file && !this.active.publishing) {
      this.active.controller.abort()
    }
  }

  remove(ids: string[]) {
    if (!Array.isArray(ids)) throw new Error('Choose files to remove.')
    const entries = ids.map(id => this.files.get(id))
    if (entries.some(file => file?.item.status === 'running' || file?.item.status === 'queued')) {
      throw new Error('Cancel the selected jobs before removing them.')
    }
    for (const file of entries) {
      if (!file) continue
      this.files.delete(file.item.id)
      if (file.path) this.paths.delete(this.pathKey(file.path))
    }
    this.notify()
  }

  completedPath(id: string): string {
    const file = this.files.get(id)
    if (file?.item.status !== 'done' || !file.output) throw new Error('This file has no completed output.')
    return file.output
  }

  async readPdfPreview(id: string): Promise<Uint8Array> {
    const file = this.files.get(id)
    if (!file || file.item.format !== 'pdf' || !file.item.pageCount) {
      throw new Error('Choose a PDF from the workspace.')
    }
    const path = file.item.pdfOperation ? this.completedPath(id) : file.path
    if (file.sourceRoot) await assertFolderFile(file.sourceRoot, path)
    const handle = await open(path, 'r')
    try {
      const { size } = await handle.stat()
      if (size > 64 * 1024 * 1024) throw new Error('Previews support PDFs up to 64 MiB. You can still edit this file using page numbers.')
      const bytes = new Uint8Array(size)
      let offset = 0
      while (offset < size) {
        this.lifetime.signal.throwIfAborted()
        const { bytesRead } = await handle.read(bytes, offset, size - offset, offset)
        if (!bytesRead) throw new Error('The PDF changed while loading. Add it again to refresh the preview.')
        offset += bytesRead
      }
      if (!Buffer.from(bytes.buffer, 0, Math.min(size, 1024)).includes('%PDF-')) {
        throw new Error('This file no longer contains a PDF. Add it again to refresh the preview.')
      }
      return bytes
    } finally { await handle.close() }
  }

  async shutdown() {
    this.lifetime.abort()
    this.waiting = []
    this.active?.controller.abort()
    await Promise.all([this.draining, this.imports])
  }

  private pathKey(path: string): string {
    return process.platform === 'win32' ? normalize(path).toLowerCase() : normalize(path)
  }

  private async encode(job: PendingJob, temporary: string, signal: AbortSignal) {
    if (job.kind === 'youtube') {
      return downloadYoutube(job.url, job.format, temporary, job.tools, this.mediaTools.ffmpeg, signal, progress => {
        this.updateProgress(job.file, signal, progress)
      })
    }
    if (job.kind === 'pdf') {
      for (const source of job.sources) {
        if (source.sourceRoot) await assertFolderFile(source.sourceRoot, source.path)
      }
      return editPdf(job.sources.map(source => source.path), temporary, job.request, this.qpdf, signal)
    }
    const { file, settings } = job
    if (file.sourceRoot) await assertFolderFile(file.sourceRoot, file.path)
    signal.throwIfAborted()
    if (settings.format === 'pdf') {
      if (!this.soffice) throw new Error(missingOffice)
      if (!isDocumentFormat(file.item.format)) throw new Error('Choose a DOCX or ODT document for PDF output.')
      await encodeDocument(file.path, temporary, file.item.format, this.soffice, signal)
      return
    }
    if (isImageFormat(settings.format)) {
      await runWorker({ operation: 'convert', input: file.path, temporary, settings }, signal)
      return
    }
    if (!file.media) throw new Error('This file has no compatible audio or video stream.')
    await encodeMedia(file.path, temporary, file.media, settings.format, this.mediaTools, signal, percent => {
      // The encoder reports zero when its fresh probe finds a duration.
      if (!Number.isFinite(percent) || (file.item.progress === undefined && percent !== 0)) return
      this.updateProgress(file, signal, percent)
    })
  }

  private updateProgress(file: SelectedFile, signal: AbortSignal, percent: number) {
    if (this.active?.controller.signal !== signal || this.active.publishing || signal.aborted) return
    const progress = Math.min(99, Math.floor(percent))
    if (progress <= (file.item.progress ?? -1)) return
    file.item.progress = progress
    this.notify()
  }

  private async drain() {
    let job: PendingJob | undefined
    while ((job = this.waiting.shift())) {
      const { file, folder } = job
      const controller = new AbortController()
      const active = { file, controller, publishing: false }
      this.active = active
      file.item.status = 'running'
      this.notify()
      let temporary: string | undefined
      let outcome: FileStatus = 'failed'
      let detail: string | undefined
      try {
        temporary = await createTemporaryOutput(folder)
        controller.signal.throwIfAborted()
        const result = await this.encode(job, temporary, controller.signal)
        controller.signal.throwIfAborted()
        // Once publication starts it owns the final result, including a concurrent cancel.
        active.publishing = true
        if (job.kind === 'youtube') {
          if (!result || !('name' in result)) throw new Error('The download did not produce an output file.')
          file.output = await publishOutputAt(temporary, join(folder, result.name))
        } else {
          const format = job.kind === 'pdf' ? 'pdf' : job.settings.format
          file.output = job.outputPath
            ? await publishOutputAt(temporary, job.outputPath)
            : await publishOutput(temporary, file.path || file.item.name, folder, format)
        }
        if (result) Object.assign(file.item, result)
        outcome = 'done'
      } catch (error) {
        outcome = controller.signal.aborted ? 'cancelled' : 'failed'
        if (!controller.signal.aborted) detail = errorMessage(error)
      } finally {
        if (temporary) {
          try {
            await discardTemporaryOutput(temporary)
          } catch (error) {
            if (!file.output) outcome = 'failed'
            detail = `Temporary file cleanup failed. ${errorMessage(error)}`
          }
        }
        this.active = undefined
        file.item.status = outcome
        if (outcome === 'done' && file.item.progress !== undefined) file.item.progress = 100
        else delete file.item.progress
        if (file.output) file.item.outputName = basename(file.output)
        if (detail) file.item.error = detail
        this.notify()
      }
    }
  }
}
