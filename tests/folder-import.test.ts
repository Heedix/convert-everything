import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { assertFolderFile, FolderImports } from '../src/main/folder-import'

let fixture: string
let source: string
let folders: FolderImports

beforeEach(async () => {
  fixture = await mkdtemp(join(tmpdir(), 'convert-everything-folder-'))
  source = join(fixture, 'Sources')
  await mkdir(source)
  folders = new FolderImports()
})

afterEach(async () => {
  folders.close()
  if (relative(resolve(tmpdir()), dirname(fixture)) !== '') throw new Error('Unexpected temporary fixture location')
  await rm(fixture, { recursive: true, force: true, maxRetries: 3 })
})

it('imports only previewed extensions, optionally recurses and consumes exactly one preview', async () => {
  const nested = join(source, 'Töne')
  await mkdir(nested)
  await Promise.all([
    writeFile(join(source, 'Cover.JPEG'), 'image'),
    writeFile(join(source, 'notes.txt'), 'notes'),
    writeFile(join(nested, 'report.DOCX'), 'doc'),
    writeFile(join(nested, 'track.flac'), 'audio'),
  ])
  const flat = await folders.choose(source)
  expect(flat).toMatchObject({ name: 'Sources', skipped: 0, incomplete: false, includeSubfolders: false, files: ['Cover.JPEG'] })
  const deep = await folders.rescan(flat.folderId, true)
  expect(deep.files).toEqual(['Cover.JPEG', join('Töne', 'report.DOCX'), join('Töne', 'track.flac')])
  expect(deep.folderId).toBe(flat.folderId)
  expect(deep.previewId).not.toBe(flat.previewId)
  expect(() => folders.take(flat.previewId)).toThrow('preview')
  await expect(folders.rescan('wrong-id', true)).rejects.toThrow('source folder')
  await writeFile(join(source, 'appeared-after-preview.png'), 'image')
  const selection = folders.take(deep.previewId)
  expect(selection.paths.map(path => relative(selection.root, path))).toEqual(deep.files)
  expect(() => folders.take(deep.previewId)).toThrow('preview')
})

it('skips directory links and rejects a previewed path later replaced by a link', async context => {
  const nested = join(source, 'folder')
  const outside = join(fixture, 'outside')
  await Promise.all([mkdir(nested), mkdir(outside)])
  await Promise.all([writeFile(join(nested, 'record.odt'), 'original'), writeFile(join(outside, 'record.odt'), 'other')])
  try {
    await symlink(outside, join(source, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error
    context.skip('Directory link creation is unavailable in this filesystem sandbox.')
    return
  }
  const flat = await folders.choose(source)
  const deep = await folders.rescan(flat.folderId, true)
  expect(deep.skipped).toBe(1)
  expect(deep.files).toEqual([join('folder', 'record.odt')])
  const { root, paths: [path] } = folders.take(deep.previewId)
  await assertFolderFile(root, path)
  await rename(nested, join(source, 'moved'))
  await symlink(outside, nested, process.platform === 'win32' ? 'junction' : 'dir')
  await expect(assertFolderFile(root, path)).rejects.toThrow('Scan the source folder again')
  await expect(folders.choose(nested)).rejects.toThrow('without a link')
})

it('invalidates an overlapping scan and bounds an oversized preview', async () => {
  for (let first = 0; first < 1001; first += 40) {
    const count = Math.min(40, 1001 - first)
    await Promise.all(Array.from({ length: count }, (_, n) => writeFile(join(source, `${first + n}.png`), '')))
  }
  const flat = await folders.choose(source)
  expect(flat.incomplete).toBe(true)
  expect(flat.files).toHaveLength(1000)
  const replaced = folders.rescan(flat.folderId, true)
  const latest = folders.rescan(flat.folderId, false)
  await expect(replaced).rejects.toThrow()
  const final = await latest
  expect(folders.take(final.previewId).paths).toHaveLength(1000)
}, 20_000)
