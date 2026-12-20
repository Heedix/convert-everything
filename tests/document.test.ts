import { mkdtemp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { encodeDocument, findLibreOffice, inspectDocument } from '../src/engine/document'
import { writeDocumentFixtures, zipParts } from './fixtures/documents.mjs'

const signal = new AbortController().signal
const office = await findLibreOffice()
let folder: string
let fixtures: Awaited<ReturnType<typeof writeDocumentFixtures>>
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'document-engine-test-'))
  fixtures = await writeDocumentFixtures(folder)
})
afterAll(async () => {
  if (folder) await rm(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
})

it.each(['docx', 'odt'] as const)('identifies %s independent of the extension', async format => {
  const contents = await readFile(fixtures[format])
  const name = join(folder, format + '.bin')
  await writeFile(name, contents)
  expect(await inspectDocument(name, signal)).toEqual({ format, width: null, height: null, size: contents.length })
})

it('distinguishes unrelated packages, broken archives, and disguised XML', async () => {
  const name = join(folder, 'invalid.docx')
  await writeFile(name, zipParts({ 'article.svg': '<svg/>' }))
  await expect(inspectDocument(name, signal)).rejects.toThrow(/not a supported DOCX or ODT/i)
  await writeFile(name, (await readFile(fixtures.docx)).subarray(0, 100))
  await expect(inspectDocument(name, signal)).rejects.toThrow(/damaged/i)
  await writeFile(name, zipParts({ mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': '<svg xmlns="http://www.w3.org/2000/svg"/>' }))
  await expect(inspectDocument(name, signal)).rejects.toThrow(/damaged/i)
})

it('bounds inflated metadata and observes aborts during inspection', async () => {
  const name = join(folder, 'excessive.odt')
  await writeFile(name, zipParts({ mimetype: 'a'.repeat(4096), 'content.xml': '<document/>' }))
  await expect(inspectDocument(name, signal)).rejects.toThrow(/size limit/i)
  await expect(inspectDocument(fixtures.docx, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})

it('finds installed and explicitly configured Writer executables', async () => {
  const program = join(folder, 'LibreOffice', 'program')
  await mkdir(program, { recursive: true })
  const candidate = join(program, 'soffice.com')
  await writeFile(candidate, '')
  await expect(findLibreOffice({ ProgramFiles: folder })).resolves.toBe(candidate)
  await expect(findLibreOffice({ CONVERT_EVERYTHING_SOFFICE: candidate })).resolves.toBe(candidate)
  await expect(findLibreOffice({ CONVERT_EVERYTHING_SOFFICE: 'relative/soffice.exe' })).resolves.toBeNull()
  await expect(findLibreOffice({})).resolves.toBeNull()
})

it('revalidates the input and reports a missing installation', async () => {
  const unavailable = join(folder, 'missing', 'soffice.com')
  const temporary = join(folder, 'reserved.tmp')
  await writeFile(temporary, '')
  await expect(encodeDocument(fixtures.odt, temporary, 'docx', unavailable, signal)).rejects.toThrow(/format changed/i)
  await expect(encodeDocument(fixtures.odt, temporary, 'odt', unavailable, signal)).rejects.toThrow(/Install LibreOffice/i)
  expect((await stat(temporary)).size).toBe(0)
})

it.skipIf(!office).each(['docx', 'odt'] as const)('exports a two-page %s with its table and embedded image using installed Writer', async format => {
  const temporary = join(folder, format + '-export.tmp')
  const original = await readFile(fixtures[format])
  await writeFile(temporary, '')
  await encodeDocument(fixtures[format], temporary, format, office!, signal)
  const pdf = (await readFile(temporary)).toString('latin1')
  expect(pdf).toMatch(/^%PDF-/)
  expect(pdf).toMatch(/%%EOF\s*$/)
  expect(pdf).toMatch(/\/Subtype\s*\/Image\b/)
  expect(pdf).toMatch(/\/Count\s+2\b/)
  expect(await readFile(fixtures[format])).toEqual(original)
}, 195_000)

it.skipIf(!office || process.platform !== 'win32')('cancels the private Writer and removes its scratch directory', async () => {
  const jobRoot = join(folder, 'job temp')
  await mkdir(jobRoot)
  vi.stubEnv('TEMP', jobRoot)
  vi.stubEnv('TMP', jobRoot)
  const controller = new AbortController()
  const temporary = join(folder, 'cancelled.tmp')
  await writeFile(temporary, '')
  try {
    const conversion = encodeDocument(fixtures.docx, temporary, 'docx', office!, controller.signal)
    const outcome = conversion.then(() => 'finished', (error: Error) => error.name)
    let active = true
    void outcome.then(() => { active = false })
    const deadline = Date.now() + 30_000
    while (active && Date.now() < deadline) {
      const [job] = await readdir(jobRoot)
      if (job && await stat(join(jobRoot, job, 'profile', '.lock')).then(() => true, () => false)) break
      await delay(10)
    }
    controller.abort()
    expect(await outcome).toBe('AbortError')
    expect(await readdir(jobRoot)).toEqual([])
    expect((await stat(temporary)).size).toBe(0)
    await rename(temporary, temporary + '.discarded')
  } finally { controller.abort(); vi.unstubAllEnvs() }
}, 60_000)
