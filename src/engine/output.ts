import { randomUUID } from 'node:crypto'
import { link, open, unlink } from 'node:fs/promises'
import { basename, extname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { OutputFormat } from '../shared/contracts'

export async function createTemporaryOutput(folder: string): Promise<string> {
  const path = join(folder, `.convert-everything-${randomUUID()}.tmp`)
  const handle = await open(path, 'wx', 0o600)
  await handle.close()
  return path
}

export async function discardTemporaryOutput(path: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await unlink(path)
      return
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'ENOENT') return
      if (attempt >= 4 || (code !== 'EBUSY' && code !== 'EPERM')) throw error
      // A just-exited native worker or a Windows scanner can briefly hold the file.
      await delay(50 * (attempt + 1))
    }
  }
}

export function outputExtension(format: OutputFormat) {
  return format === 'jpeg' ? 'jpg' : format
}

export function outputFileName(sourcePath: string, format: OutputFormat) {
  return `${basename(sourcePath, extname(sourcePath))}.${outputExtension(format)}`
}

export function withOutputExtension(path: string, format: OutputFormat) {
  const extension = extname(path).toLowerCase()
  const expected = '.' + outputExtension(format)
  if (extension === expected || (format === 'jpeg' && extension === '.jpeg')) return path
  return path + expected
}

export async function publishOutput(temporaryPath: string, sourcePath: string, folder: string, format: OutputFormat): Promise<string> {
  return publishOutputAt(temporaryPath, join(folder, outputFileName(sourcePath, format)))
}

export async function publishOutputAt(temporaryPath: string, preferredPath: string): Promise<string> {
  const extension = extname(preferredPath)
  const stem = preferredPath.slice(0, preferredPath.length - extension.length)
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? '' : ` (${index})`
    const destination = `${stem}${suffix}${extension}`
    try {
      // Creating a hard link is an atomic, no-replace publish. The destination
      // always refers to the complete encoded file, including with competing jobs.
      await link(temporaryPath, destination)
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException
      if (code === 'EEXIST') continue
      // Windows maps ERROR_INVALID_FUNCTION to EISDIR for an unsupported link.
      const unsupportedWindowsLink = process.platform === 'win32' && (code === 'EINVAL' || code === 'EISDIR')
      if (unsupportedWindowsLink || code === 'ENOTSUP' || code === 'EOPNOTSUPP' || code === 'ENOSYS' || code === 'EPERM') {
        throw new Error('Choose a writable output folder that supports hard links, such as a local NTFS drive.')
      }
      throw error
    }
    // After publication, a cleanup failure cannot invalidate the finished output.
    // The queue can retry cleanup in its finally block.
    await discardTemporaryOutput(temporaryPath).catch((error: unknown) => console.warn('Temporary output cleanup failed', error))
    return destination
  }
}
