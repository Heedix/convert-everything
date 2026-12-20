import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import { supportsPair, type MediaInputFormat, type MediaOutputFormat } from '../shared/contracts'

export interface MediaTools { ffmpeg: string; ffprobe: string }

interface MediaInfo {
  format: MediaInputFormat
  width: number | null
  height: number | null
  size: number
  duration: number | null
  hasAudio: boolean
  hasVideo: boolean
}

interface ProbeStream {
  codec_type?: string
  width?: number
  height?: number
  duration?: string
  channels?: number
  bits_per_raw_sample?: string
  disposition?: { attached_pic?: number; timed_thumbnails?: number; still_image?: number }
}

interface ProbeResult {
  format?: { format_name?: string; duration?: string; tags?: { major_brand?: string } }
  streams?: ProbeStream[]
}

const unsupported = 'Unsupported or damaged file. Choose a supported image or a WAV, FLAC, or MP4 file.'
const toolUnavailable = 'The bundled media tools could not start. Reinstall the app or check access to its files.'
const inputRestrictions = ['-protocol_whitelist', 'file', '-format_whitelist', 'wav,flac,mov,mp4,m4a,3gp,3g2,mj2']

class ToolExitError extends Error {}

function runTool(executable: string, args: string[], signal: AbortSignal, readOutput: (chunk: string) => void): Promise<void> {
  signal.throwIfAborted()
  if (!isAbsolute(executable)) throw new Error('The bundled media tools could not be located. Reinstall the app.')

  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let failure: Error | undefined
    let diagnostic = ''
    const stop = () => { child.kill('SIGKILL') }
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (failure || signal.aborted) return
      try {
        readOutput(chunk)
      } catch (error) {
        failure = error instanceof Error ? error : new Error('Unexpected media tool output.')
        stop()
      }
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-8192) })
    child.once('error', () => { failure = new Error(toolUnavailable) })
    // 'close' follows termination and closure of all pipes. A cancelled job can
    // safely discard its temporary file as soon as this promise settles.
    child.once('close', code => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (failure) reject(failure)
      // A missing or incompatible shared DLL can prevent startup after spawn.
      else if (code !== null && [0xc0000135, 0xc0000139, 0xc000007b].includes(code >>> 0)) reject(new Error(toolUnavailable))
      else if (code !== 0) reject(new ToolExitError(diagnostic))
      else resolve()
    })
  })
}

function positive(value: number | string | undefined): number | null {
  const number = Number(value)
  return Number.isFinite(number) && number > 0 ? number : null
}

function container(result: ProbeResult): MediaInputFormat {
  const name = result.format?.format_name
  if (name === 'wav' || name === 'flac') return name
  // The MOV demuxer also recognizes QuickTime, 3GP and still image containers.
  // Check the ftyp major brand so those aren't silently offered MP4 profiles.
  const brand = result.format?.tags?.major_brand ?? ''
  if (name?.split(',').includes('mp4') && /^(?:isom|iso[2-9a-z]|mp4[12v]|avc[1-4]|M4[ABVP] |MSNV|XAVC|dash|cmf[cs])$/.test(brand)) return 'mp4'
  throw new Error(unsupported)
}

async function probe(input: string, tools: MediaTools, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!isAbsolute(input)) throw new Error('Choose a file on disk.')
  const file = await stat(input).catch(() => { throw new Error('The selected media file could not be read. Check its location and permissions.') })
  if (!file.isFile()) throw new Error('Choose a regular media file.')
  let json = ''
  const args = ['-v', 'error', ...inputRestrictions, '-show_entries',
    'format=format_name,duration:format_tags=major_brand:stream=codec_type,width,height,duration,channels,bits_per_raw_sample:stream_disposition=attached_pic,timed_thumbnails,still_image',
    '-of', 'json', '-i', input]
  try {
    await runTool(tools.ffprobe, args, signal, chunk => {
      if (json.length + chunk.length > 256 * 1024) throw new Error('This file contains too much stream information to process.')
      json += chunk
    })
  } catch (error) {
    if (error instanceof ToolExitError) {
      if (/permission denied|access denied/i.test(error.message)) throw new Error('Access to the selected media file was denied.')
      throw new Error(unsupported)
    }
    throw error
  }
  let result: ProbeResult
  try { result = JSON.parse(json) } catch { throw new Error('The media file could not be inspected.') }
  const format = container(result)
  const streams = result.streams ?? []
  const audio = streams.find(stream => stream.codec_type === 'audio')
  const video = format === 'mp4' ? streams.find(stream => stream.codec_type === 'video'
    && !stream.disposition?.attached_pic && !stream.disposition?.timed_thumbnails && !stream.disposition?.still_image) : undefined
  if (!audio && !video) throw new Error('This file contains no supported audio or video stream.')
  const streamDuration = Math.max(positive(video?.duration) ?? 0, positive(audio?.duration) ?? 0)
  const info: MediaInfo = { format, width: positive(video?.width), height: positive(video?.height), size: file.size,
    duration: positive(result.format?.duration) ?? positive(streamDuration), hasAudio: !!audio, hasVideo: !!video }
  return { info, audio }
}

export async function inspectMedia(input: string, tools: MediaTools, signal: AbortSignal): Promise<MediaInfo> {
  return (await probe(input, tools, signal)).info
}

export async function encodeMedia(input: string, temporary: string, source: MediaInfo, format: MediaOutputFormat,
  tools: MediaTools, signal: AbortSignal, onProgress: (percent: number) => void): Promise<void> {
  if (!isAbsolute(temporary)) throw new Error('The temporary output path is invalid.')
  const { info, audio } = await probe(input, tools, signal)
  if (info.format !== source.format) throw new Error('The source format has changed. Remove the file and add it again.')
  if (!supportsPair(info.format, format, info)) throw new Error('This conversion requires a different source format or media stream.')

  const demuxer = info.format === 'mp4' ? 'mov' : info.format
  const args = ['-hide_banner', '-v', 'error', '-nostdin', '-y', '-xerror', '-abort_on', 'empty_output',
    '-nostats', '-stats_period', '0.25', '-progress', 'pipe:1', ...inputRestrictions, '-f', demuxer]
  if (demuxer === 'mov') args.push('-enable_drefs', '0', '-use_absolute_path', '0')
  args.push('-i', input, '-map_metadata', '-1', '-map_chapters', '-1')
  switch (format) {
    case 'mp3':
      args.push('-map', '0:a:0', '-c:a', 'libmp3lame', '-q:a', '2')
      if ((audio?.channels ?? 0) > 2) args.push('-ac', '2')
      break
    case 'wav': {
      const bits = positive(audio?.bits_per_raw_sample) ?? 32
      args.push('-map', '0:a:0', '-c:a', bits <= 16 ? 'pcm_s16le' : bits <= 24 ? 'pcm_s24le' : 'pcm_s32le', '-rf64', 'auto')
      break
    }
    case 'webm':
      args.push('-map', '0:V:0', '-map', '0:a:0?', '-c:v', 'libvpx-vp9', '-crf', '32', '-b:v', '0',
        '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k')
      break
  }
  args.push('-f', format, temporary)
  let pending = ''
  let lastPercent = -1
  const duration = info.duration
  if (duration) { onProgress(0); lastPercent = 0 }
  try {
    await runTool(tools.ffmpeg, args, signal, chunk => {
      if (!duration) return
      const lines = (pending + chunk).split(/\r?\n/)
      pending = lines.pop() ?? ''
      if (pending.length > 4096) throw new Error('The encoder returned invalid progress data.')
      for (const line of lines) {
        if (!line.startsWith('out_time_us=')) continue
        const microseconds = Number(line.slice('out_time_us='.length))
        const percent = Math.min(99, Math.floor(microseconds / 1_000_000 / duration * 100))
        if (Number.isFinite(percent) && percent > lastPercent) { lastPercent = percent; onProgress(percent) }
      }
    })
  } catch (error) {
    if (!(error instanceof ToolExitError)) throw error
    if (/write error|no space|disk full|permission denied|access denied|error opening output/i.test(error.message)) {
      throw new Error('The media output could not be written. Check free space and access to the output folder.')
    }
    throw new Error('Media conversion failed. The stream may be damaged or use an unsupported codec.')
  }
  if (duration) onProgress(100)
}
