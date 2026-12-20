import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { encodeImage, inspectImage } from '../src/engine/image'
import { createTemporaryOutput, discardTemporaryOutput, publishOutput } from '../src/engine/output'
import { availableOutputs, DEFAULT_SETTINGS, FORMATS, isImageFormat, type ImageFormat } from '../src/shared/contracts'

let folder: string

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'convert-everything-engine-'))
})

afterEach(async () => {
  await rm(folder, { recursive: true, force: true })
})

function sample(format: ImageFormat) {
  return sharp({ create: { width: 18, height: 12, channels: 4, background: '#132b5780' } })
    .toFormat(format).toBuffer()
}

const pairs = FORMATS.filter(isImageFormat).flatMap(input => availableOutputs(input).map(output => ({ input, output })))

it.each(pairs)('detects $input by content and publishes a readable $output', async ({ input, output }) => {
  const source = join(folder, 'Sommer in Köln 🪁.bin')
  const original = await sample(input)
  await writeFile(source, original)
  expect(await inspectImage(source)).toEqual({ format: input, width: 18, height: 12, size: original.length })

  const temporary = await createTemporaryOutput(folder)
  await encodeImage(source, temporary, { ...DEFAULT_SETTINGS, format: output })
  const result = await publishOutput(temporary, source, folder, output)
  expect(basename(result)).toBe(`Sommer in Köln 🪁.${output === 'jpeg' ? 'jpg' : output}`)
  const published = await readFile(result)
  expect(await sharp(published).metadata()).toMatchObject({ format: output, width: 18, height: 12 })
  const pixels = await sharp(published).ensureAlpha().raw().toBuffer()
  expect(pixels[3]).toBe(input === 'jpeg' || output === 'jpeg' ? 255 : 128)
  expect(await readFile(source)).toEqual(original)
  await expect(stat(temporary)).rejects.toMatchObject({ code: 'ENOENT' })
})

it('fills transparent pixels with the requested JPEG background', async () => {
  const source = join(folder, 'transparent.png')
  await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00000000' } }).png().toFile(source)
  const temporary = await createTemporaryOutput(folder)
  await encodeImage(source, temporary, { format: 'jpeg', quality: 100, background: '#28b464' })
  const pixel = await sharp(temporary).raw().toBuffer()
  for (const [channel, expected] of [40, 180, 100].entries()) expect(Math.abs(pixel[channel] - expected)).toBeLessThanOrEqual(2)
})

it('applies EXIF orientation before saving a JPEG source as PNG', async () => {
  const source = join(folder, 'portrait.jpg')
  await sharp(await sample('jpeg')).withMetadata({ orientation: 6 }).jpeg().toFile(source)
  expect(await inspectImage(source)).toMatchObject({ width: 12, height: 18 })
  const temporary = await createTemporaryOutput(folder)
  await encodeImage(source, temporary, { ...DEFAULT_SETTINGS, format: 'png' })
  const result = await sharp(temporary).metadata()
  expect([result.width, result.height, result.orientation]).toEqual([12, 18, undefined])
})

it.each(['jpeg', 'webp'] as const)('uses the selected %s quality', async format => {
  const raw = Buffer.alloc(96 * 96 * 3)
  for (let i = 0; i < raw.length; i++) raw[i] = ((i * 61) ^ (i >> 2)) & 255
  const source = join(folder, 'pattern.png')
  await sharp(raw, { raw: { width: 96, height: 96, channels: 3 } }).png().toFile(source)
  const low = await createTemporaryOutput(folder)
  const high = await createTemporaryOutput(folder)
  await encodeImage(source, low, { ...DEFAULT_SETTINGS, format, quality: 10 })
  await encodeImage(source, high, { ...DEFAULT_SETTINGS, format, quality: 95 })
  expect((await stat(high)).size).toBeGreaterThan((await stat(low)).size)
})

it('rejects animation even if the PNG loader would return a still frame', async () => {
  // Two 1 × 1 APNG frames, red and blue.
  const source = join(folder, 'animation.png')
  const frames = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAABAAAAAQAAAAAAAAAAAAEACgAAWn8w0AAAAA1JREFUeJxj+M/A8B8ABQAB/4mZPR0AAAAaZmNUTAAAAAEAAAABAAAAAQAAAAAAAAAAAAEACgAAwQzaBAAAABFmZEFUAAAAAnicY2Bg+P8fAAMCAf/1e6XXAAAAAElFTkSuQmCC'
  await writeFile(source, Buffer.from(frames, 'base64'))
  await expect(inspectImage(source)).rejects.toThrow(/animated/i)
})

it('rejects animated WebP', async () => {
  const source = join(folder, 'animation.webp')
  await sharp(Buffer.from([255, 0, 0, 0, 0, 255]), { raw: { width: 1, height: 2, channels: 3, pageHeight: 1 } })
    .webp({ delay: [100, 100], loop: 0 }).toFile(source)
  await expect(inspectImage(source)).rejects.toThrow(/animated/i)
})

it('rejects oversized dimensions before decoding pixels', async () => {
  const bytes = await sample('png')
  bytes.writeUInt32BE(20_000, 16)
  bytes.writeUInt32BE(20_000, 20)
  bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29)
  const source = join(folder, 'large.png')
  await writeFile(source, bytes)
  await expect(inspectImage(source)).rejects.toThrow(/100 megapixel/i)
})

it('reports a damaged image and can discard failed or cancelled temporary work', async () => {
  const source = join(folder, 'broken.png')
  const truncated = (await sample('png')).subarray(0, 36)
  await writeFile(source, truncated)
  const temporary = await createTemporaryOutput(folder)
  await expect(encodeImage(source, temporary, DEFAULT_SETTINGS)).rejects.toThrow(/damaged or incomplete/i)
  await discardTemporaryOutput(temporary)
  await discardTemporaryOutput(temporary)
  expect(await readdir(folder)).toEqual(['broken.png'])
  expect(await readFile(source)).toEqual(truncated)
})

it('reports a truncated WebP container', async () => {
  const source = join(folder, 'truncated.bin')
  await writeFile(source, Buffer.from('524946460400000057454250', 'hex'))
  await expect(inspectImage(source)).rejects.toThrow(/damaged or incomplete/i)
})

it('distinguishes corruption discovered while decoding pixels from a failed write', async () => {
  const bytes = await sample('png')
  bytes[bytes.indexOf('IDAT') + 4] ^= 0x80
  const source = join(folder, 'bad-pixels.png')
  const temporary = await createTemporaryOutput(folder)
  await writeFile(source, bytes)
  await expect(encodeImage(source, temporary, DEFAULT_SETTINGS)).rejects.toThrow(/damaged or incomplete/i)
  await writeFile(source, await sample('png'))
  await expect(encodeImage(source, join(folder, 'missing-folder', 'output.tmp'), DEFAULT_SETTINGS)).rejects.toThrow(/could not be written/i)
})

it('reports the target format dimension limit for a very wide image', async () => {
  const source = join(folder, 'panorama.png')
  await sharp({ create: { width: 20_000, height: 1, channels: 3, background: 'white' } }).png().toFile(source)
  const temporary = await createTemporaryOutput(folder)
  await expect(encodeImage(source, temporary, { ...DEFAULT_SETTINGS, format: 'webp' })).rejects.toThrow(/dimensions exceed/i)
})

it('preserves the original and existing outputs during concurrent publication', async () => {
  const source = join(folder, 'photo.jpg') // A PNG with a misleading extension.
  const original = await sample('png')
  await writeFile(source, original)
  await writeFile(join(folder, 'photo (2).jpg'), 'existing')
  const outputs = await Promise.all([1, 2].map(async () => {
    const temporary = await createTemporaryOutput(folder)
    await encodeImage(source, temporary, DEFAULT_SETTINGS)
    return basename(await publishOutput(temporary, source, folder, 'jpeg'))
  }))
  expect(outputs.sort()).toEqual(['photo (3).jpg', 'photo (4).jpg'])
  expect(await readFile(source)).toEqual(original)
  expect(await readFile(join(folder, 'photo (2).jpg'), 'utf8')).toBe('existing')
  expect((await readdir(folder)).length).toBe(4)
})

it('validates input contents and registry settings again at conversion time', async () => {
  const source = join(folder, 'changed.png')
  const temporary = await createTemporaryOutput(folder)
  await writeFile(source, await sample('png'))
  await expect(inspectImage(source)).resolves.toMatchObject({ format: 'png' })
  await writeFile(source, await sample('jpeg'))
  await expect(encodeImage(source, temporary, DEFAULT_SETTINGS)).rejects.toThrow(/different output format/i)
  await expect(encodeImage(source, temporary, { ...DEFAULT_SETTINGS, quality: 0 })).rejects.toThrow(/settings/i)
  await writeFile(source, 'This is a text document.')
  await expect(inspectImage(source)).rejects.toThrow(/unsupported file type/i)
})
