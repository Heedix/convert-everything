import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { editPdf, inspectPdf } from '../src/engine/pdf'
import { pdfPageRanges, togglePdfPage } from '../src/shared/pdf-pages'
import { writePdfFixture } from './fixtures/pdf.mjs'

const qpdf = resolve('vendor/qpdf/bin/qpdf.exe')
const run = promisify(execFile)
const signal = new AbortController().signal
let testFolder: string
let input: string
let output: string

beforeEach(async () => {
  testFolder = await mkdtemp(join(tmpdir(), 'convert-everything-pdf-test-'))
  input = join(testFolder, 'Seiten Grün.pdf')
  output = join(testFolder, 'result.tmp')
  await writePdfFixture(input, ['Alpha 1', 'Alpha 2', 'Alpha 3'])
  await writeFile(output, '')
})

afterEach(async () => {
  if (dirname(testFolder) === tmpdir() && basename(testFolder).startsWith('convert-everything-pdf-test-')) {
    await rm(testFolder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

async function pageTexts(path: string) {
  const { stdout } = await run(qpdf, ['--json', '--json-key=pages', path])
  const { pages }: { pages: { contents: string[] }[] } = JSON.parse(stdout)
  return Promise.all(pages.map(async page => {
    const ref = page.contents[0].replace(/^(\d+) (\d+) R$/, '$1,$2')
    return (await run(qpdf, [`--show-object=${ref}`, '--filtered-stream-data', path])).stdout
  }))
}

it('preserves order in selections and rejects invalid or empty cuts', () => {
  expect(pdfPageRanges('5, 1–3', 5)).toBe('5,1-3')
  expect(pdfPageRanges('4, 2', 6, true)).toBe('1,3,5-6')
  expect(() => pdfPageRanges('1-3', 3, true)).toThrow('Leave at least one')
  expect(() => pdfPageRanges('1-3, 2', 3)).toThrow('only once')
  expect(() => pdfPageRanges('4', 3)).toThrow('has 3 pages')
  expect(() => pdfPageRanges('0,', 3)).toThrow('Enter page numbers')
  expect(togglePdfPage('3', 1, 3)).toBe('3,1')
  expect(togglePdfPage('3,1', 2, 3)).toBe('3,1-2')
  expect(togglePdfPage('1-4', 2, 4)).toBe('1,3-4')
})

it('compresses the streams without changing the source or page content', async () => {
  const original = await readFile(input)
  const result = await editPdf([input], output, { operation: 'compress', fileId: 'input', compression: 'lossless' }, qpdf, signal)
  expect(result).toEqual({ pageCount: 3, size: (await stat(output)).size, sourceSize: original.length })
  expect(result.size).toBeLessThan(original.length / 2)
  expect(await pageTexts(output)).toEqual(await pageTexts(input))
  expect(await readFile(input)).toEqual(original)
})

it('optionally converts eligible large images to JPEG', async () => {
  await writePdfFixture(input, ['Image compression'], true)
  await editPdf([input], output, { operation: 'compress', fileId: 'input', compression: 'images' }, qpdf, signal)
  const { stdout } = await run(qpdf, ['--json', '--json-key=pages', output])
  const document = JSON.parse(stdout)
  expect(document.pages[0].images[0].filter).toContain('/DCTDecode')
  expect((await stat(output)).size).toBeLessThan((await stat(input)).size)
})

it('keeps pages in the requested order and removes selected ranges', async () => {
  await editPdf([input], output, { operation: 'keep', fileId: 'input', pages: '3,1' }, qpdf, signal)
  expect(await pageTexts(output)).toEqual([expect.stringContaining('Alpha 3'), expect.stringContaining('Alpha 1')])
  await editPdf([input], output, { operation: 'remove', fileId: 'input', pages: '2-3' }, qpdf, signal)
  expect(await pageTexts(output)).toEqual([expect.stringContaining('Alpha 1')])
})

it('merges files in the chosen order and rotates only selected pages', async () => {
  const second = join(testFolder, 'Second & file.pdf')
  await writePdfFixture(second, ['Beta 1'])
  await editPdf([second, input], output, { operation: 'merge', fileIds: ['second', 'input'] }, qpdf, signal)
  expect(await pageTexts(output)).toEqual(['Beta 1', 'Alpha 1', 'Alpha 2', 'Alpha 3'].map(text => expect.stringContaining(text)))
  await editPdf([input], output, { operation: 'rotate', fileId: 'input', pages: '2', angle: 90 }, qpdf, signal)
  const { stdout } = await run(qpdf, ['--show-pages', output])
  const rotatedPage = /^page 2: (\d+) (\d+) R\r?$/m.exec(stdout)
  expect(rotatedPage).toBeTruthy()
  const rotation = await run(qpdf, [`--show-object=${rotatedPage![1]},${rotatedPage![2]}`, output])
  expect(rotation.stdout).toContain('/Rotate 90')
})

it('rejects encrypted PDFs and honours cancellation', async () => {
  const protectedPdf = join(testFolder, 'Locked.pdf')
  await run(qpdf, [input, '--encrypt', '', 'owner-pass', '256', '--', protectedPdf])
  await expect(inspectPdf(protectedPdf, qpdf, signal)).rejects.toThrow('encrypted')
  await expect(inspectPdf(input, qpdf, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
})
