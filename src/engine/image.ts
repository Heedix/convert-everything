import { open } from 'node:fs/promises'
import sharp, { type Metadata } from 'sharp'
import { isImageFormat, supportsPair, validSettings, type ConversionSettings } from '../shared/contracts'
import { imageFormatFromHeader } from './image-signature'

const maximumPixels = 100_000_000
const maximumBytes = 256 * 1024 * 1024
const decodingOptions = { limitInputPixels: maximumPixels, failOn: 'warning' } as const

const corruptMessage = 'This image is damaged or incomplete. Choose an intact copy.'
const pixelLimitMessage = 'This image exceeds the 100 megapixel limit.'
const animatedMessage = 'Animated images are unsupported. Choose a static JPEG, PNG, or WebP.'

// libvips can expose only the default still frame of an APNG. Inspect chunk headers
// before decoding so animation is never silently flattened, even for one-frame files.
function checkPng(bytes: Buffer): void {
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('latin1', offset + 4, offset + 8)
    const next = offset + 12 + length
    if (next > bytes.length) throw new Error(corruptMessage)
    if (type === 'acTL' || type === 'fcTL') throw new Error(animatedMessage)
    if (type === 'IEND' && length === 0) return
    offset = next
  }
  throw new Error(corruptMessage)
}

function checkWebp(bytes: Buffer): void {
  const end = 8 + bytes.readUInt32LE(4)
  if (end < 20 || end > bytes.length) throw new Error(corruptMessage)
  let offset = 12
  while (offset + 8 <= end) {
    const type = bytes.toString('latin1', offset, offset + 4)
    const length = bytes.readUInt32LE(offset + 4)
    const next = offset + 8 + length + (length % 2)
    if (next > end) throw new Error(corruptMessage)
    if (type === 'ANIM' || type === 'ANMF' || (type === 'VP8X' && length > 0 && (bytes[offset + 8] & 2) !== 0)) {
      throw new Error(animatedMessage)
    }
    offset = next
  }
  if (offset !== end) throw new Error(corruptMessage)
}

async function readSource(sourcePath: string): Promise<Buffer> {
  const handle = await open(sourcePath, 'r')
  try {
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error('Choose an image file.')
    if (stat.size > maximumBytes) throw new Error('This file exceeds the 256 MiB input limit.')
    // Read the measured length from one open file. Replacing the path during a job
    // cannot change the bytes between our checks and the native decoder.
    const bytes = Buffer.allocUnsafe(stat.size)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (bytesRead === 0) throw new Error('The file changed while it was being read. Add it again.')
      offset += bytesRead
    }
    return bytes
  } finally {
    await handle.close()
  }
}

async function loadImage(sourcePath: string) {
  const bytes = await readSource(sourcePath).catch((error: NodeJS.ErrnoException) => {
    if (error.code) throw new Error('The input file could not be read. Check that it still exists and is accessible.')
    throw error
  })
  const format = imageFormatFromHeader(bytes)
  if (!format) throw new Error('Unsupported file type or damaged header. Choose a static JPEG, PNG, or WebP image.')
  if (format === 'png') checkPng(bytes)
  if (format === 'webp') checkWebp(bytes)
  const pipeline = sharp(bytes, decodingOptions)
  let metadata: Metadata
  try {
    metadata = await pipeline.metadata()
  } catch (error) {
    if (error instanceof Error && /pixel limit/i.test(error.message)) throw new Error(pixelLimitMessage)
    throw new Error(corruptMessage)
  }
  if (metadata.format !== format || !metadata.width || !metadata.height) throw new Error(corruptMessage)
  if ((metadata.pages ?? 1) > 1) throw new Error(animatedMessage)
  if (metadata.width * metadata.height > maximumPixels) throw new Error(pixelLimitMessage)
  const orientation = metadata.orientation ?? 1
  const swapAxes = orientation >= 5 && orientation <= 8
  const description = {
    format,
    width: swapAxes ? metadata.height : metadata.width,
    height: swapAxes ? metadata.width : metadata.height,
    size: bytes.length
  }
  return { description, pipeline }
}

export async function inspectImage(sourcePath: string) {
  return (await loadImage(sourcePath)).description
}

export async function encodeImage(sourcePath: string, temporaryPath: string, settings: ConversionSettings): Promise<void> {
  if (!validSettings(settings) || !isImageFormat(settings.format)) throw new Error('The image conversion settings are invalid.')
  const { description, pipeline } = await loadImage(sourcePath)
  if (!supportsPair(description.format, settings.format)) throw new Error('Choose a different output format for this image.')
  pipeline.rotate()
  switch (settings.format) {
    case 'jpeg':
      pipeline.flatten({ background: settings.background }).jpeg({ quality: settings.quality })
      break
    case 'png':
      pipeline.png()
      break
    case 'webp':
      pipeline.webp({ quality: settings.quality })
      break
  }
  try {
    await pipeline.toFile(temporaryPath)
  } catch (error) {
    const message = error instanceof Error ? error.message : ''
    if (/too large for the (JPEG|WebP) format/i.test(message)) {
      throw new Error(`The image dimensions exceed the ${settings.format.toUpperCase()} encoder limit.`)
    }
    // A decoder failure may also produce a secondary "unable to write to target"
    // message. Report the source problem before considering output errors.
    if (/premature end|read error|corrupt|truncated|unable to parse|bad huffman|IDAT:|incomplete image/i.test(message)) {
      throw new Error(corruptMessage)
    }
    if (/write|no space|disk full|permission|access denied|unable to open/i.test(message)) {
      throw new Error('The image could not be written. Check free space and access to the output folder.')
    }
    throw new Error('The image could not be encoded. Check the input image and output folder.')
  }
}
