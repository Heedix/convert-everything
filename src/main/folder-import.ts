import { randomUUID } from 'node:crypto'
import { lstat, opendir, realpath } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path'
import { SOURCE_EXTENSIONS, type FolderPreview } from '../shared/contracts'

const supported = new Set<string>(SOURCE_EXTENSIONS)
const maxEntries = 25_000
const maxFiles = 1_000
const maxPathCharacters = 256 * 1024

// Files can move between showing the preview and opening a queued job.
export async function assertFolderFile(root: string, path: string): Promise<void> {
  const resolved = await realpath(path)
  const inside = relative(root, resolved)
  if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside) ||
      relative(path, resolved) !== '' || !(await lstat(path)).isFile()) {
    throw new Error('The previewed file moved or became a link. Scan the source folder again.')
  }
}

interface Selection { id: string; path: string }

export class FolderImports {
  private selected?: Selection
  private current?: { preview: FolderPreview; root: string }
  private scanning?: AbortController

  choose(path: string): Promise<FolderPreview> {
    if (!isAbsolute(path)) throw new Error('Choose a local source folder.')
    this.selected = { id: randomUUID(), path }
    return this.rescan(this.selected.id, false)
  }

  async rescan(folderId: string, includeSubfolders: boolean): Promise<FolderPreview> {
    const selection = this.selected
    if (!selection || folderId !== selection.id || typeof includeSubfolders !== 'boolean') {
      throw new Error('Choose the source folder again.')
    }
    this.scanning?.abort()
    this.current = undefined
    const scan = this.scanning = new AbortController()
    const { signal } = scan
    try {
      const rootStat = await lstat(selection.path)
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('Choose a source folder directly, without a link.')
      const root = await realpath(selection.path)
      const preview: FolderPreview = {
        folderId, previewId: randomUUID(), name: basename(root) || root, includeSubfolders, files: [], skipped: 0, incomplete: false,
      }
      const directories = [root]
      let visited = 0
      let characters = 0
      while (directories.length && !preview.incomplete) {
        signal.throwIfAborted()
        const path = directories.pop()!
        try {
          if (relative(path, await realpath(path)) !== '') { preview.skipped++; continue }
          const entries = await opendir(path)
          for await (const entry of entries) {
            signal.throwIfAborted()
            if (++visited > maxEntries) { preview.incomplete = true; break }
            if (entry.isSymbolicLink()) { preview.skipped++; continue }
            const child = join(path, entry.name)
            if (includeSubfolders && entry.isDirectory()) directories.push(child)
            if (!entry.isFile() || !supported.has(extname(entry.name).slice(1).toLowerCase())) continue
            const name = relative(root, child)
            characters += name.length
            if (preview.files.length >= maxFiles || characters > maxPathCharacters) { preview.incomplete = true; break }
            preview.files.push(name)
          }
        } catch (error) {
          signal.throwIfAborted()
          if (path === root) throw error
          preview.skipped++
        }
      }
      signal.throwIfAborted()
      preview.files.sort()
      this.current = { preview, root }
      return preview
    } finally {
      if (this.scanning === scan) this.scanning = undefined
    }
  }

  take(previewId: string): { root: string; paths: string[] } {
    const current = this.current
    if (!current || current.preview.previewId !== previewId) throw new Error('This folder preview has changed. Scan the folder again.')
    this.current = undefined
    this.selected = undefined
    return { root: current.root, paths: current.preview.files.map(name => join(current.root, name)) }
  }

  close() {
    this.scanning?.abort()
    this.current = undefined
    this.selected = undefined
  }
}
