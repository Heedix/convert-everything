import { availableOutputs, isImageFormat } from '../shared/contracts'
import type { ConversionSettings, FileItem, OutputFormat } from '../shared/contracts'

export function fileOptions(file: FileItem, defaults: ConversionSettings, override?: Partial<ConversionSettings>) {
  const streams = file.hasAudio !== undefined && file.hasVideo !== undefined
    ? { hasAudio: file.hasAudio, hasVideo: file.hasVideo } : undefined
  const outputs = file.format ? availableOutputs(file.format, streams) : []
  const settings = { ...defaults, ...override }
  // Keep an explicit file choice. An image whose batch format matches its source
  // also needs a choice. Other files inherit a compatible profile from the registry.
  const sameImage = isImageFormat(file.format) && file.format === settings.format
  if (!override?.format && !sameImage && !outputs.includes(settings.format) && outputs.length) {
    settings.format = outputs[0]
  }
  return { file, outputs, settings, valid: outputs.includes(settings.format) }
}

export function formatDuration(seconds: number) {
  if (seconds < 1) return '< 1 s'
  const total = Math.floor(seconds)
  const minutes = Math.floor(total / 60)
  const remainder = String(total % 60).padStart(2, '0')
  if (minutes < 60) return `${minutes}:${remainder}`
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`
}

export function formatSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 ** 2) return `${Math.round(size / 1024)} KB`
  if (size < 1024 ** 3) return `${(size / 1024 ** 2).toFixed(1)} MB`
  return `${(size / 1024 ** 3).toFixed(1)} GB`
}

export function compressionSavings(size: number, sourceSize?: number) {
  if (!sourceSize) return
  if (size === sourceSize) return 'Same size as source'
  const percent = 100 * (1 - size / sourceSize)
  if (percent < 1) return 'Less than 1% smaller'
  if (percent > 99) return 'More than 99% smaller'
  return `${Math.round(percent)}% smaller`
}

export function profileDescription(output: OutputFormat, file?: FileItem) {
  switch (output) {
    case 'pdf': return 'Export the document as a PDF with LibreOffice Writer.'
    case 'mp3': return file?.format === 'mp4' ? 'Extract audio as MP3 · VBR quality 2' : 'MP3 audio · VBR quality 2'
    case 'wav': return 'Uncompressed PCM at the source sample rate'
    case 'webm': return file?.hasAudio === false ? 'VP9 video' : 'VP9 video with Opus audio when present'
  }
}
