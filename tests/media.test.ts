import { execFile } from 'node:child_process'
import { access, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { encodeMedia, inspectMedia } from '../src/engine/media'
import { availableOutputs } from '../src/shared/contracts'

const exec = promisify(execFile)
const bin = resolve('vendor', 'ffmpeg', 'bin')
const tools = { ffmpeg: join(bin, 'ffmpeg.exe'), ffprobe: join(bin, 'ffprobe.exe') }
const signal = new AbortController().signal
let folder: string
const path = (name: string) => join(folder, name)
const inspect = (name: string) => inspectMedia(path(name), tools, signal)

async function fixture(args: string[], name: string) {
  await exec(tools.ffmpeg, ['-hide_banner', '-v', 'error', '-nostdin', ...args, path(name)], { windowsHide: true })
}

async function encodedStreams(name: string): Promise<Array<{ codec_name: string; sample_rate?: string; channels?: number }>> {
  const { stdout } = await exec(tools.ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', path(name)], { windowsHide: true })
  return JSON.parse(stdout).streams
}

beforeAll(async () => {
  await Promise.all([access(tools.ffmpeg), access(tools.ffprobe)]).catch(() => {
    throw new Error('Run npm run prepare:media to install the FFmpeg binaries for the media tests.')
  })
  folder = await mkdtemp(join(tmpdir(), 'convert-everything-media-'))
  const tone = ['-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.8:sample_rate=48000']
  // Deliberately use unrelated extensions and a path with spaces and Unicode.
  await fixture([...tone, '-f', 'wav'], 'Grüner Ton.bin')
  await fixture([...tone, '-c:a', 'flac', '-sample_fmt', 's32', '-f', 'flac'], 'lossless.bin')
  await fixture(['-f', 'lavfi', '-i', 'testsrc2=size=64x48:rate=10', ...tone,
    '-t', '0.8', '-c:v', 'mpeg4', '-c:a', 'aac', '-f', 'mp4'], 'movie.bin')
  await fixture(['-i', path('movie.bin'), '-an', '-c:v', 'copy', '-f', 'mp4'], 'silent.bin')
}, 30_000)

afterAll(async () => {
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
})

it.each([
  ['Grüner Ton.bin', 'wav', 'mp3', ['mp3']],
  ['lossless.bin', 'flac', 'wav', ['pcm_s24le']],
  ['movie.bin', 'mp4', 'webm', ['vp9', 'opus']],
  ['movie.bin', 'mp4', 'mp3', ['mp3']],
  ['silent.bin', 'mp4', 'webm', ['vp9']]
] as const)('detects %s as %s and encodes %s', async (input, sourceFormat, outputFormat, codecs) => {
  const source = await inspect(input)
  expect(source).toMatchObject({ format: sourceFormat, hasAudio: input !== 'silent.bin', hasVideo: sourceFormat === 'mp4',
    width: sourceFormat === 'mp4' ? 64 : null, height: sourceFormat === 'mp4' ? 48 : null })
  expect(source.size).toBeGreaterThan(0)
  expect(source.duration).toBeCloseTo(0.8, 1)
  const original = await readFile(path(input))
  const temporary = `${input}-${outputFormat}.tmp`
  await writeFile(path(temporary), '')
  const progress: number[] = []
  await encodeMedia(path(input), path(temporary), source, outputFormat, tools, signal, value => progress.push(value))
  const streams = await encodedStreams(temporary)
  expect(streams.map(stream => stream.codec_name)).toEqual(codecs)
  if (outputFormat === 'wav') expect(streams[0]).toMatchObject({ sample_rate: '48000', channels: 1 })
  expect(await readFile(path(input))).toEqual(original)
  expect(progress[0]).toBe(0)
  expect(progress.at(-1)).toBe(100)
  expect(progress).toEqual([...new Set(progress)].sort((a, b) => a - b))
})

it('offers only supported profiles for silent video and audio-only MP4 with cover art', async () => {
  await sharp({ create: { width: 32, height: 32, channels: 3, background: 'green' } }).jpeg().toFile(path('cover.jpg'))
  await fixture(['-i', path('movie.bin'), '-i', path('cover.jpg'), '-map', '0:a:0', '-map', '1:v:0', '-c', 'copy',
    '-disposition:v:0', 'attached_pic', '-f', 'mp4'], 'song.mp4')
  const song = await inspect('song.mp4')
  expect(song).toMatchObject({ format: 'mp4', hasAudio: true, hasVideo: false, width: null, height: null })
  expect(availableOutputs('mp4', song)).toEqual(['mp3'])
  await expect(encodeMedia(path('song.mp4'), path('cover.tmp'), song, 'webm', tools, signal, () => {})).rejects.toThrow(/stream/i)
  const silent = await inspect('silent.bin')
  expect(availableOutputs('mp4', silent)).toEqual(['webm'])
  await expect(encodeMedia(path('silent.bin'), path('silent.tmp'), silent, 'mp3', tools, signal, () => {})).rejects.toThrow(/stream/i)
})

it('rejects QuickTime, unrelated containers and missing source files', async () => {
  await fixture(['-i', path('movie.bin'), '-c', 'copy', '-f', 'mov'], 'actually-mov.mp4')
  await expect(inspect('actually-mov.mp4')).rejects.toThrow(/unsupported/i)
  await writeFile(path('actually-text.wav'), 'A document, not a sound file.')
  await expect(inspect('actually-text.wav')).rejects.toThrow(/unsupported/i)
  await expect(inspect('missing.wav')).rejects.toThrow(/could not be read/i)
})

it('rechecks the container at conversion time', async () => {
  await writeFile(path('changed.wav'), await readFile(path('Grüner Ton.bin')))
  const before = await inspect('changed.wav')
  await writeFile(path('changed.wav'), await readFile(path('lossless.bin')))
  await expect(encodeMedia(path('changed.wav'), path('changed.tmp'), before, 'mp3', tools, signal, () => {})).rejects.toThrow(/format has changed/i)
})

it('identifies unavailable bundled tools separately from invalid media', async () => {
  const unavailable = { ...tools, ffprobe: path('missing-ffprobe.exe') }
  await expect(inspectMedia(path('Grüner Ton.bin'), unavailable, signal)).rejects.toThrow(/bundled media tools could not start/i)
})

it('aborts an active encoder, closes its temporary output, and allows another conversion', async () => {
  await fixture(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24', '-t', '8', '-c:v', 'mpeg4', '-q:v', '4', '-f', 'mp4'], 'long.mp4')
  const source = await inspect('long.mp4')
  const controller = new AbortController()
  const progress: number[] = []
  const temporary = path('cancel.tmp')
  const conversion = encodeMedia(path('long.mp4'), temporary, source, 'webm', tools, controller.signal, value => {
    progress.push(value)
    if (value > 0 && value < 100) controller.abort()
  })
  await expect(conversion).rejects.toMatchObject({ name: 'AbortError' })
  expect(progress.at(-1)).toBeLessThan(100)
  await rename(temporary, path('discarded.tmp'))
  const next = await inspect('Grüner Ton.bin')
  await encodeMedia(path('Grüner Ton.bin'), path('next.tmp'), next, 'mp3', tools, signal, () => {})
  expect((await encodedStreams('next.tmp'))[0].codec_name).toBe('mp3')
}, 30_000)
