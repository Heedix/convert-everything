import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../src/shared/contracts'
import type { encodeMedia, inspectMedia, MediaTools } from '../src/engine/media'
import type { encodeDocument, findLibreOffice, inspectDocument } from '../src/engine/document'
import type { downloadYoutube, findYoutubeTools } from '../src/engine/youtube'
import { Preferences } from '../src/main/preferences'
import type { ImageInfo, ImageTask } from '../src/main/worker-protocol'
import { Workspace } from '../src/main/workspace'

const worker = vi.hoisted(() => vi.fn<(task: ImageTask, signal: AbortSignal) => Promise<ImageInfo | void>>())
vi.mock('../src/main/run-worker', () => ({ runWorker: worker }))
const media = vi.hoisted(() => ({ inspectMedia: vi.fn<typeof inspectMedia>(), encodeMedia: vi.fn<typeof encodeMedia>() }))
vi.mock('../src/engine/media', () => media)
const office = vi.hoisted(() => ({
  inspectDocument: vi.fn<typeof inspectDocument>(), encodeDocument: vi.fn<typeof encodeDocument>(), findLibreOffice: vi.fn<typeof findLibreOffice>(),
}))
vi.mock('../src/engine/document', () => office)
const youtube = vi.hoisted(() => ({
  findYoutubeTools: vi.fn<typeof findYoutubeTools>(), downloadYoutube: vi.fn<typeof downloadYoutube>(),
}))
vi.mock('../src/engine/youtube', async importOriginal => ({
  ...await importOriginal<typeof import('../src/engine/youtube')>(), ...youtube,
}))
const mediaTools: MediaTools = { ffmpeg: 'bundled-ffmpeg', ffprobe: 'bundled-ffprobe' }
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

describe('desktop workspace', () => {
  let folder: string
  let sources: string
  let desk: Workspace
  const notify = vi.fn<() => void>()

  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), 'convert-everything-queue-'))
    sources = await mkdtemp(join(tmpdir(), 'convert-everything-inputs-'))
    notify.mockReset()
    media.inspectMedia.mockReset()
    media.encodeMedia.mockReset()
    office.inspectDocument.mockReset()
    office.encodeDocument.mockReset()
    office.findLibreOffice.mockReset()
    youtube.findYoutubeTools.mockReset()
    youtube.downloadYoutube.mockReset()
    desk = new Workspace(DEFAULT_SETTINGS, notify, mediaTools)
    desk.selectFolder(folder)
    worker.mockReset()
    worker.mockImplementation(async task => {
      if (task.operation === 'inspect') return { format: 'png', width: 10, height: 20, size: 90 }
      await writeFile(task.temporary, 'complete')
    })
  })

  afterEach(async () => {
    await desk.shutdown()
    for (const directory of [folder, sources]) {
      for (const name of await readdir(directory)) await unlink(join(directory, name))
      await rmdir(directory)
    }
  })

  async function importTestImages(names: string[]) {
    const paths = names.map(name => join(sources, name))
    for (const path of paths) await writeFile(path, pngHeader)
    await desk.importFiles(paths)
  }

  function startAll() {
    const state = desk.snapshot()
    desk.start(state.folder!.id, state.files.map(file => ({ fileId: file.id, settings: DEFAULT_SETTINGS })))
  }

  it('validates YouTube links and publishes MP3 and MP4 downloads without overwriting existing files', async () => {
    const folderId = desk.snapshot().folder!.id
    const link = 'https://youtu.be/BaW_jenozKc?si=example'
    expect(() => desk.startYoutube(folderId, link, 'mp3')).toThrow('Install yt-dlp')
    youtube.findYoutubeTools.mockResolvedValue({ downloader: 'yt-dlp', deno: 'deno' })
    await desk.refreshYoutube()
    expect(() => desk.startYoutube(folderId, 'https://youtube.com.example.org/watch?v=BaW_jenozKc', 'mp3')).toThrow('YouTube video')
    expect(() => desk.startYoutube(folderId, 'https://youtube.com/playlist?list=foo', 'mp3')).toThrow('one YouTube video')
    expect(() => desk.startYoutube(folderId, link, 'avi')).toThrow('MP3 or MP4')
    await writeFile(join(folder, 'Sample.mp3'), 'existing')
    youtube.downloadYoutube.mockImplementation(async (url, format, temporary, _tools, _ffmpeg, _signal, onProgress) => {
      expect(url).toBe('https://www.youtube.com/watch?v=BaW_jenozKc')
      await writeFile(temporary, format)
      onProgress(50)
      return { name: 'Sample.' + format, size: format.length }
    })
    desk.startYoutube(folderId, link, 'mp3')
    desk.startYoutube(folderId, 'https://www.youtube.com/shorts/BaW_jenozKc', 'mp4')
    await vi.waitFor(() => expect(desk.snapshot().files.map(file => file.status)).toEqual(['done', 'done']))
    expect(await readFile(join(folder, 'Sample.mp3'), 'utf8')).toBe('existing')
    expect(await readFile(join(folder, 'Sample (2).mp3'), 'utf8')).toBe('mp3')
    expect(await readFile(join(folder, 'Sample.mp4'), 'utf8')).toBe('mp4')
    expect(desk.snapshot().files.map(file => file.progress)).toEqual([100, 100])
  })

  it('rejects an invalid batch before starting any jobs', async () => {
    await importTestImages(['a.png', 'b.png'])
    const { files, folder: destination } = desk.snapshot()
    expect(() => desk.start(destination!.id, [
      { fileId: files[0].id, settings: DEFAULT_SETTINGS },
      { fileId: files[1].id, settings: { ...DEFAULT_SETTINGS, format: 'png' } },
    ])).toThrow('unsupported')
    expect(desk.snapshot().files.map(file => file.status)).toEqual(['ready', 'ready'])
    expect(await readdir(folder)).toEqual([])
  })

  it('cancels a running writer and a waiting job, then completes the next file', async () => {
    await importTestImages(['a.png', 'b.png', 'c.png'])
    let started!: () => void
    const writing = new Promise<void>(resolve => { started = resolve })
    worker.mockImplementationOnce(async (task, signal) => {
      if (task.operation !== 'convert') throw Error('Expected a conversion')
      await writeFile(task.temporary, 'partial')
      started()
      await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    })
    startAll()
    await writing
    const [active, queued] = desk.snapshot().files
    expect(active.status).toBe('running')
    expect(queued.status).toBe('queued')
    desk.cancel(queued.id)
    desk.cancel(active.id)
    await vi.waitFor(() => expect(desk.snapshot().files.map(file => file.status)).toEqual(['cancelled', 'cancelled', 'done']))
    expect(await readdir(folder)).toEqual(['c.jpg'])
    expect(await readFile(join(folder, 'c.jpg'), 'utf8')).toBe('complete')
    expect(() => desk.completedPath(active.id)).toThrow('no completed output')
  })

  it('recovers after a conversion error and permits a fresh retry', async () => {
    await importTestImages(['bad.png', 'next.png'])
    worker.mockImplementationOnce(async task => {
      if (task.operation !== 'convert') throw Error('Expected a conversion')
      await writeFile(task.temporary, 'partial')
      throw Error('Image data is damaged')
    })
    startAll()
    await vi.waitFor(() => expect(desk.snapshot().files[1].status).toBe('done'))
    const [failed, completed] = desk.snapshot().files
    expect(failed.error).toContain('damaged')
    expect(desk.completedPath(completed.id)).toBe(join(folder, 'next.jpg'))
    expect(await readdir(folder)).toEqual(['next.jpg'])
    desk.start(desk.snapshot().folder!.id, [{ fileId: failed.id, settings: DEFAULT_SETTINGS }])
    await vi.waitFor(() => expect(desk.snapshot().files[0].status).toBe('done'))
    expect(desk.snapshot().files[0].error).toBeUndefined()
  })

  it('cancels Save as without queuing a job and preserves a conflicting custom path', async () => {
    await importTestImages(['Source.png'])
    const state = desk.snapshot()
    const request = { fileId: state.files[0].id, settings: DEFAULT_SETTINGS }
    await desk.saveJobAs(request, async () => undefined)
    expect(desk.snapshot()).toEqual(state)

    const chosen = join(sources, 'Named version.jpeg')
    await writeFile(chosen, 'existing file')
    await desk.saveJobAs(request, async (suggested, format) => {
      expect(suggested).toBe(join(folder, 'Source.jpg'))
      expect(format).toBe('jpeg')
      return chosen
    })
    await vi.waitFor(() => expect(desk.snapshot().files[0].status).toBe('done'))
    expect(desk.completedPath(request.fileId)).toBe(join(sources, 'Named version (2).jpeg'))
    expect(await readFile(chosen, 'utf8')).toBe('existing file')
    expect(await readFile(desk.completedPath(request.fileId), 'utf8')).toBe('complete')
    expect(desk.snapshot().folder).toEqual(state.folder)
    expect(await readdir(folder)).toEqual([])
  })

  it('retains the most recent preference change across restarts', async () => {
    const store = new Preferences(folder)
    await writeFile(join(folder, 'preferences.json'), '{')
    expect(await store.read()).toEqual(DEFAULT_SETTINGS)
    const latest = { ...DEFAULT_SETTINGS, quality: 64 }
    await Promise.all([store.write({ ...DEFAULT_SETTINGS, quality: 12 }), store.write(latest)])
    expect(await new Preferences(folder).read()).toEqual(latest)
    expect(await readdir(folder)).toEqual(['preferences.json'])
  })

  it('recognizes documents without LibreOffice, then enables PDF conversion after detection', async () => {
    const input = join(sources, 'report.bin')
    await writeFile(input, Buffer.from([0x50, 0x4b, 3, 4]))
    office.inspectDocument.mockResolvedValue({ format: 'odt', width: null, height: null, size: 4 })
    await desk.importFiles([input], sources)
    await importTestImages(['photo.png'])
    const state = desk.snapshot()
    const [doc, photo] = state.files
    const pdf = { fileId: doc.id, settings: { ...DEFAULT_SETTINGS, format: 'pdf' } } as const
    expect(doc).toMatchObject({ format: 'odt', status: 'ready' })
    expect(state.libreOfficeAvailable).toBe(false)
    expect(() => desk.start(state.folder!.id, [pdf])).toThrow('Install LibreOffice')
    desk.start(state.folder!.id, [{ fileId: photo.id, settings: DEFAULT_SETTINGS }])
    await vi.waitFor(() => expect(desk.snapshot().files[1].status).toBe('done'))
    office.findLibreOffice.mockResolvedValue('detected-soffice')
    await desk.refreshLibreOffice()
    expect(desk.snapshot().libreOfficeAvailable).toBe(true)
    office.encodeDocument.mockImplementation(async (path, temporary, format, executable) => {
      expect([path, format, executable]).toEqual([input, 'odt', 'detected-soffice'])
      await writeFile(temporary, '%PDF-test')
    })
    await writeFile(join(folder, 'report.pdf'), 'existing')
    desk.start(state.folder!.id, [pdf])
    await vi.waitFor(() => expect(desk.snapshot().files[0].status).toBe('done'))
    expect(await readFile(join(folder, 'report (2).pdf'), 'utf8')).toBe('%PDF-test')
    expect(await readFile(join(folder, 'report.pdf'), 'utf8')).toBe('existing')
    expect(media.inspectMedia).not.toHaveBeenCalled()
  })

  it('dispatches by content, validates MP4 streams and publishes mixed jobs', async () => {
    await importTestImages(['photo.wav'])
    const videoPath = join(sources, 'clip.png')
    await writeFile(videoPath, 'video fixture')
    const info = { format: 'mp4', width: 32, height: 24, size: 13, duration: 1, hasAudio: false, hasVideo: true } as const
    media.inspectMedia.mockResolvedValue(info)
    await desk.importFiles([videoPath])
    const state = desk.snapshot()
    const [photo, clip] = state.files
    expect(photo.format).toBe('png')
    expect(clip).toMatchObject(info)
    expect(media.inspectMedia).toHaveBeenCalledWith(videoPath, mediaTools, expect.any(AbortSignal))
    expect(() => desk.start(state.folder!.id, [{ fileId: clip.id, settings: { ...DEFAULT_SETTINGS, format: 'mp3' } }])).toThrow('unsupported')
    const progress: number[] = []
    notify.mockImplementation(() => {
      const row = desk.snapshot().files[1]
      if (row.progress !== undefined) progress.push(row.progress)
    })
    let previousReport!: (percent: number) => void
    media.encodeMedia.mockImplementationOnce(async (_input, temporary, _source, _format, _tools, _signal, report) => {
      expect(desk.snapshot().files[0].status).toBe('done')
      previousReport = report
      report(0)
      report(45)
      report(30)
      report(45)
      report(100)
      await writeFile(temporary, 'webm output')
    })
    await writeFile(join(folder, 'clip.webm'), 'existing output')
    desk.start(state.folder!.id, [
      { fileId: photo.id, settings: DEFAULT_SETTINGS },
      { fileId: clip.id, settings: { ...DEFAULT_SETTINGS, format: 'webm' } },
    ])
    await vi.waitFor(() => expect(desk.snapshot().files[1].status).toBe('done'))
    expect(progress).toEqual([0, 45, 99, 100])
    expect(await readFile(join(folder, 'clip.webm'), 'utf8')).toBe('existing output')
    expect(await readFile(join(folder, 'clip (2).webm'), 'utf8')).toBe('webm output')
    expect(desk.snapshot().files[0].progress).toBeUndefined()
    // A retry owns a different reporter, even though the row ID is reused.
    media.encodeMedia.mockImplementationOnce(async (_input, temporary, _source, _format, _tools, _signal, report) => {
      report(0)
      previousReport(70)
      expect(desk.snapshot().files[1].progress).toBe(0)
      await writeFile(temporary, 'retry')
    })
    desk.start(state.folder!.id, [{ fileId: clip.id, settings: { ...DEFAULT_SETTINGS, format: 'webm' } }])
    await vi.waitFor(() => expect(desk.snapshot().files[1].status).toBe('done'))
  })

  it('cancels media with unknown duration and continues with the next image', async () => {
    const source = join(sources, 'song.flac')
    await writeFile(source, 'audio fixture')
    media.inspectMedia.mockResolvedValue({ format: 'flac', width: null, height: null, size: 13, duration: null, hasAudio: true, hasVideo: false })
    await desk.importFiles([source])
    await importTestImages(['next.png'])
    let started!: () => void
    const writing = new Promise<void>(resolve => { started = resolve })
    media.encodeMedia.mockImplementation(async (_input, temporary, _source, _format, _tools, signal, report) => {
      await writeFile(temporary, 'partial')
      report(40)
      started()
      await new Promise<void>((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
    })
    const state = desk.snapshot()
    const [audio, photo] = state.files
    desk.start(state.folder!.id, [
      { fileId: audio.id, settings: { ...DEFAULT_SETTINGS, format: 'wav' } },
      { fileId: photo.id, settings: DEFAULT_SETTINGS },
    ])
    await writing
    expect(desk.snapshot().files[0].progress).toBeUndefined()
    desk.cancel(audio.id)
    await vi.waitFor(() => expect(desk.snapshot().files.map(file => file.status)).toEqual(['cancelled', 'done']))
    expect(await readdir(folder)).toEqual(['next.jpg'])
    expect(await readFile(source, 'utf8')).toBe('audio fixture')
  })

  it('reads previous preferences only for a missing default-profile file', async () => {
    const profile = join(folder, 'Convert Everything')
    const previous = join(folder, 'FormatDock')
    const previousFile = join(previous, 'preferences.json')
    const currentFile = join(profile, 'preferences.json')
    await mkdir(profile)
    await mkdir(previous)
    try {
      const old = { ...DEFAULT_SETTINGS, quality: 45 }
      const current = { ...DEFAULT_SETTINGS, quality: 91 }
      const original = JSON.stringify(old)
      await writeFile(previousFile, original)
      const store = Preferences.forDesktop(profile, folder, false)
      expect(await store.read()).toEqual(old)
      expect(await Preferences.forDesktop(profile, folder, true).read()).toEqual(DEFAULT_SETTINGS)
      expect(await Preferences.forDesktop(join(folder, 'custom'), folder, false).read()).toEqual(DEFAULT_SETTINGS)
      await writeFile(currentFile, '{')
      expect(await store.read()).toEqual(DEFAULT_SETTINGS)
      await store.write(current)
      expect(await store.read()).toEqual(current)
      expect(await readFile(previousFile, 'utf8')).toBe(original)
      await unlink(currentFile)
      await writeFile(previousFile, '{"quality":1000}')
      expect(await store.read()).toEqual(DEFAULT_SETTINGS)
    } finally {
      await rm(currentFile, { force: true })
      await rm(previousFile, { force: true })
      await rmdir(profile)
      await rmdir(previous)
    }
  })

  it.runIf(process.platform === 'win32')('recovers from denied access to a Windows output folder', async context => {
    const target = join(folder, 'locked')
    const source = join(folder, 'original.png')
    await mkdir(target)
    await writeFile(source, pngHeader)
    const icacls = promisify(execFile)
    try {
      // Deny file creation only in this disposable directory. The SID is language-independent.
      await icacls('icacls.exe', [target, '/deny', '*S-1-1-0:(OI)(CI)(W)'])
      const probe = join(target, 'acl-probe')
      const denied = await writeFile(probe, 'probe').then(() => false, error => {
        if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error
        return true
      })
      if (!denied) {
        await unlink(probe)
        context.skip('This filesystem sandbox does not apply NTFS deny rules.')
        return
      }
      desk.selectFolder(target)
      await desk.importFiles([source])
      startAll()
      await vi.waitFor(() => expect(desk.snapshot().files[0].status).toBe('failed'))
      expect(desk.snapshot().files[0].error).toMatch(/permissions/)
      desk.selectFolder(folder)
      startAll()
      await vi.waitFor(() => expect(desk.snapshot().files[0].status).toBe('done'))
      expect(await readFile(source)).toEqual(pngHeader)
      expect(await readFile(join(folder, 'original.jpg'), 'utf8')).toBe('complete')
    } finally {
      await icacls('icacls.exe', [target, '/remove:d', '*S-1-1-0'])
      try {
        expect(await readdir(target)).toEqual([])
      } finally {
        await rm(join(target, 'original.jpg'), { force: true })
        await rmdir(target)
      }
    }
  })
})
