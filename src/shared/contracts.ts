const imageFormats = ['jpeg', 'png', 'webp'] as const
const documentFormats = ['docx', 'odt'] as const
export const SOURCE_FORMATS = [...imageFormats, 'wav', 'flac', 'mp4', ...documentFormats, 'pdf'] as const
export const SOURCE_EXTENSIONS = [...SOURCE_FORMATS, 'jpg'] as const
export const FORMATS = [...imageFormats, 'wav', 'mp3', 'webm', 'pdf'] as const
export type ImageFormat = (typeof imageFormats)[number]
export type MediaInputFormat = 'wav' | 'flac' | 'mp4'
export type MediaOutputFormat = 'wav' | 'mp3' | 'webm'
export type DocumentInputFormat = (typeof documentFormats)[number]
export type SourceFormat = (typeof SOURCE_FORMATS)[number]
export type OutputFormat = (typeof FORMATS)[number]
export type YoutubeFormat = 'mp3' | 'mp4'
export const FORMAT_LABELS: Record<SourceFormat | OutputFormat, string> = {
  jpeg: 'JPEG', png: 'PNG', webp: 'WebP', wav: 'WAV', flac: 'FLAC', mp4: 'MP4', mp3: 'MP3', webm: 'WebM',
  docx: 'DOCX', odt: 'ODT', pdf: 'PDF'
}

export interface MediaStreams {
  hasAudio: boolean
  hasVideo: boolean
}

export function isImageFormat(format: unknown): format is ImageFormat {
  return imageFormats.some(image => image === format)
}

export function isDocumentFormat(format: unknown): format is DocumentInputFormat {
  return documentFormats.some(document => document === format)
}

// The renderer and the main process both use this conversion registry.
const outputs: Record<SourceFormat, readonly OutputFormat[]> = {
  jpeg: ['png', 'webp'],
  png: ['jpeg', 'webp'],
  webp: ['jpeg', 'png'],
  wav: ['mp3'],
  flac: ['wav'],
  mp4: ['webm', 'mp3'],
  docx: ['pdf'],
  odt: ['pdf'],
  pdf: []
}

export function availableOutputs(input: SourceFormat, streams?: MediaStreams): OutputFormat[] {
  return outputs[input].filter(output =>
    input !== 'mp4' || !streams || (output === 'webm' ? streams.hasVideo : streams.hasAudio)
  )
}

export function supportsPair(input: SourceFormat, output: OutputFormat, streams?: MediaStreams): boolean {
  return availableOutputs(input, streams).includes(output)
}

export interface ConversionSettings {
  format: OutputFormat
  quality: number
  background: string
}

export const DEFAULT_SETTINGS: ConversionSettings = { format: 'jpeg', quality: 85, background: '#ffffff' }

export function validSettings(value: unknown): value is ConversionSettings {
  if (typeof value !== 'object' || value === null) return false
  const settings = value as Partial<ConversionSettings>
  return FORMATS.some(format => format === settings.format)
    && typeof settings.quality === 'number' && Number.isInteger(settings.quality)
    && settings.quality >= 1 && settings.quality <= 100
    && typeof settings.background === 'string' && /^#[0-9a-f]{6}$/i.test(settings.background)
}

export type FileStatus = 'ready' | 'invalid' | 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface FileItem {
  id: string
  name: string
  size: number
  format: SourceFormat | null
  width: number | null
  height: number | null
  status: FileStatus
  duration?: number | null
  hasAudio?: boolean
  hasVideo?: boolean
  progress?: number
  error?: string
  outputName?: string
  pageCount?: number
  pdfOperation?: PdfOperation
  sourceSize?: number
  youtubeFormat?: YoutubeFormat
}

export type PdfOperation = 'compress' | 'merge' | 'keep' | 'remove' | 'rotate'
export type PdfPreviewAsset = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl'
export type PdfEditRequest =
  | { operation: 'compress'; fileId: string; compression: 'lossless' | 'images' }
  | { operation: 'merge'; fileIds: string[] }
  | { operation: 'keep' | 'remove'; fileId: string; pages: string }
  | { operation: 'rotate'; fileId: string; pages: string; angle: 90 | 180 | 270 }

export const PDF_OPERATION_LABELS: Record<PdfOperation, string> = {
  compress: 'Compress PDF',
  merge: 'Merge PDFs',
  keep: 'Keep pages',
  remove: 'Remove pages',
  rotate: 'Rotate pages',
}

export interface OutputFolder { id: string; name: string }
export interface FolderPreview {
  folderId: string
  previewId: string
  name: string
  includeSubfolders: boolean
  files: string[]
  skipped: number
  incomplete: boolean
}
export interface Snapshot {
  files: FileItem[]
  folder: OutputFolder | null
  preferences: ConversionSettings
  libreOfficeAvailable: boolean
  youtubeAvailable: boolean
}
export interface JobRequest { fileId: string; settings: ConversionSettings }

export type UpdateStatus =
  | { status: 'unavailable' | 'idle' | 'checking' | 'current' }
  | { status: 'available' | 'installing'; version: string }
  | { status: 'downloading'; version: string; percent: number }
  | { status: 'downloaded'; version: string; error?: string }
  | { status: 'error'; error: string }

export type UpdateState = UpdateStatus & { currentVersion: string }

export interface ConvertEverythingAPI {
  getState(): Promise<Snapshot>
  getUpdateState(): Promise<UpdateState>
  openLicenses(): Promise<void>
  checkForUpdates(): Promise<void>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  onUpdateState(listener: (state: UpdateState) => void): () => void
  pickFiles(pdfOnly?: boolean): Promise<void>
  addDroppedFiles(files: File[]): Promise<void>
  chooseImportFolder(): Promise<FolderPreview | null>
  previewImportFolder(folderId: string, includeSubfolders: boolean): Promise<FolderPreview>
  importFolder(previewId: string): Promise<void>
  pickFolder(): Promise<void>
  refreshLibreOffice(): Promise<void>
  openLibreOfficeDownload(): Promise<void>
  refreshYoutube(): Promise<void>
  openYoutubeSetup(): Promise<void>
  startYoutube(folderId: string, url: string, format: YoutubeFormat): Promise<void>
  startJobs(folderId: string, jobs: JobRequest[]): Promise<void>
  saveJobAs(job: JobRequest): Promise<void>
  startPdfEdit(folderId: string, request: PdfEditRequest): Promise<void>
  savePdfAs(request: PdfEditRequest): Promise<void>
  readPdfPreview(fileId: string): Promise<Uint8Array>
  readPdfPreviewAsset(kind: PdfPreviewAsset, filename: string): Promise<Uint8Array>
  cancelJob(fileId: string): Promise<void>
  removeFiles(ids: string[]): Promise<void>
  revealFile(fileId: string): Promise<void>
  savePreferences(settings: ConversionSettings): Promise<void>
  onState(listener: (state: Snapshot) => void): () => void
}

declare global {
  interface Window { convertEverything: ConvertEverythingAPI }
}
