import { spawn, execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import type { YoutubeFormat } from '../shared/contracts'

export interface YoutubeTools { downloader: string; deno: string }

export const missingYoutube = 'Install yt-dlp and Deno, then check again to enable YouTube downloads.'

export function youtubeVideoURL(value: unknown): string {
  if (typeof value !== 'string' || value.length > 2048) throw new Error('Enter a YouTube video link.')
  let url: URL
  try { url = new URL(value.trim()) } catch { throw new Error('Enter a valid YouTube video link.') }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('Enter an HTTPS YouTube video link.')
  let id: string | null = null
  if (url.hostname === 'youtu.be') id = url.pathname.slice(1)
  else if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v')
    else id = /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1] ?? null
  }
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error('Enter a link to one YouTube video.')
  return 'https://www.youtube.com/watch?v=' + id
}

async function findExecutable(name: string, directory: string, override?: string): Promise<string | null> {
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const executable = name + suffix
  const paths = [
    override,
    join(directory, executable),
    ...(process.env.LOCALAPPDATA ? [join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', executable)] : []),
    ...(process.env.PATH ?? '').split(delimiter).filter(isAbsolute).map(path => join(path, executable)),
  ]
  for (const candidate of paths) {
    if (candidate && isAbsolute(candidate) && await stat(candidate).then(info => info.isFile(), () => false)) return candidate
  }
  return null
}

export async function findYoutubeTools(directory: string): Promise<YoutubeTools | null> {
  const [downloader, deno] = await Promise.all([
    findExecutable('yt-dlp', directory, process.env.CONVERT_EVERYTHING_YTDLP),
    findExecutable('deno', directory, process.env.CONVERT_EVERYTHING_DENO),
  ])
  return downloader && deno ? { downloader, deno } : null
}

function safeTitle(title: string, fallback: string): string {
  const cleaned = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().replace(/[. ]+$/, '')
  const bounded = Array.from(cleaned).slice(0, 100).join('').replace(/[. ]+$/, '')
  if (!bounded || /^(?:CON|PRN|AUX|NUL|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i.test(bounded)) return fallback
  return bounded
}

function runDownload(executable: string, args: string[], signal: AbortSignal, lineReceived: (line: string) => void): Promise<void> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
    })
    let diagnostic = ''
    let pending = ''
    let failure: Error | undefined
    let stopping: Promise<void> | undefined
    const stop = () => {
      if (!child.pid || stopping) return
      if (process.platform === 'win32') {
        const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
        stopping = new Promise(done => {
          execFile(taskkill, ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }, () => {
            if (child.exitCode === null) child.kill()
            done()
          })
        })
      } else {
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      }
    }
    signal.addEventListener('abort', stop, { once: true })
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (signal.aborted || failure) return
      const lines = (pending + chunk).split(/\r?\n/)
      pending = lines.pop() ?? ''
      if (pending.length > 65536) {
        failure = new Error('The downloader returned invalid output.')
        stop()
      } else lines.forEach(lineReceived)
    })
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => { diagnostic = (diagnostic + chunk).slice(-4096) })
    child.once('error', () => { failure = new Error(missingYoutube) })
    child.once('close', async code => {
      signal.removeEventListener('abort', stop)
      await stopping
      if (signal.aborted) reject(signal.reason)
      else if (failure) reject(failure)
      else if (code !== 0) {
        const detail = diagnostic.split(/\r?\n/).reverse().find(line => line.includes('ERROR:'))
        reject(new Error(detail?.trim() || 'The YouTube download failed. Check your connection and update yt-dlp.'))
      } else {
        if (pending) lineReceived(pending)
        resolve()
      }
    })
  })
}

export async function downloadYoutube(url: string, format: YoutubeFormat, temporary: string,
  tools: YoutubeTools, ffmpeg: string, signal: AbortSignal, onProgress: (percent: number) => void) {
  const directory = await mkdtemp(join(dirname(temporary), '.convert-youtube-'))
  const fallback = new URL(url).searchParams.get('v') ?? 'YouTube'
  let title = fallback
  try {
    const args = [
      '--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-playlist', '--no-js-runtimes',
      '--js-runtimes', 'deno:' + tools.deno, '--ffmpeg-location', dirname(ffmpeg),
      '--encoding', 'utf-8', '--socket-timeout', '30', '--retries', '3', '--newline', '--progress',
      '--progress-template', 'download:PROGRESS:%(progress._percent_str)s',
      '--print', 'after_move:TITLE:%(title)j', '--no-simulate',
      '--match-filter', '!is_live', '--output', join(directory, 'download.%(ext)s'),
    ]
    if (format === 'mp3') {
      args.push('-f', 'bestaudio/best', '--extract-audio', '--audio-format', 'mp3', '--audio-quality', '2')
    } else {
      args.push('-f', 'bv[ext=mp4][vcodec^=avc1][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080][vcodec^=avc1]',
        '--merge-output-format', 'mp4')
    }
    args.push('--', url)
    await runDownload(tools.downloader, args, signal, line => {
      if (line.startsWith('TITLE:')) {
        try {
          const value = JSON.parse(line.slice(6))
          if (typeof value === 'string') title = value
        } catch { /* use video ID */ }
      } else if (line.startsWith('PROGRESS:')) {
        const progress = parseFloat(line.slice(9))
        if (Number.isFinite(progress)) onProgress(Math.max(0, Math.min(99, Math.floor(progress))))
      }
    })
    signal.throwIfAborted()
    const output = join(directory, 'download.' + format)
    const info = await stat(output).catch(() => { throw new Error('No downloadable file was returned for this video.') })
    if (!info.isFile() || !info.size) throw new Error('The downloaded file is empty.')
    await copyFile(output, temporary)
    signal.throwIfAborted()
    return { name: safeTitle(title, fallback) + '.' + format, size: info.size }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
