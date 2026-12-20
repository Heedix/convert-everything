import { spawn } from 'node:child_process'
import { copyFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import type { PdfEditRequest } from '../shared/contracts'
import { pdfPageRanges } from '../shared/pdf-pages'

const missingTool = 'The bundled PDF editor could not start. Reinstall Convert Everything.'

function runQpdf(tool: string, args: string[], signal: AbortSignal): Promise<{ code: number | null; output: string; detail: string }> {
  signal.throwIfAborted()
  if (!isAbsolute(tool)) throw new Error(missingTool)
  // Keep the quoted command line within the Windows process limit.
  if (args.reduce((length, part) => length + part.length * 2 + 3, tool.length * 2) > 31_000) {
    throw new Error('The combined file paths are too long. Use fewer PDFs or move them to a shorter path.')
  }
  const timeout = AbortSignal.timeout(180_000)
  const lifetime = AbortSignal.any([signal, timeout])
  return new Promise((resolve, reject) => {
    const process = spawn(tool, args, { cwd: dirname(tool), shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const stop = () => { process.kill('SIGKILL') }
    let output = ''
    let detail = ''
    let failed = false
    lifetime.addEventListener('abort', stop, { once: true })
    process.stdout.setEncoding('utf8').on('data', chunk => { output = (output + chunk).slice(-4096) })
    process.stderr.setEncoding('utf8').on('data', chunk => { detail = (detail + chunk).slice(-4096) })
    process.once('error', () => { failed = true })
    process.once('close', code => {
      lifetime.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (timeout.aborted) reject(new Error('PDF processing timed out. Try a smaller document or merge fewer files.'))
      else if (failed || (code !== null && [0xc0000135, 0xc0000139, 0xc000007b].includes(code >>> 0))) reject(new Error(missingTool))
      else resolve({ code, output: output.trim(), detail })
    })
  })
}

export async function inspectPdf(input: string, tool: string, signal: AbortSignal) {
  if (!isAbsolute(input)) throw new Error('Choose a PDF file on disk.')
  const file = await stat(input)
  if (!file.isFile()) throw new Error('Choose a PDF file.')
  const encryption = await runQpdf(tool, ['--is-encrypted', input], signal)
  if (encryption.code === 0) throw new Error('This PDF is encrypted. Add an unlocked copy to edit it.')
  const result = await runQpdf(tool, ['--show-npages', input], signal)
  const pageCount = Number(result.output)
  if (result.code !== 0 || !Number.isSafeInteger(pageCount) || pageCount < 1) {
    throw new Error('This PDF could not be read. Check that it opens and contains at least one page.')
  }
  return { format: 'pdf' as const, size: file.size, width: null, height: null, pageCount }
}

export async function editPdf(inputs: string[], temporary: string, request: PdfEditRequest, tool: string, signal: AbortSignal) {
  const info = []
  for (const path of inputs) info.push(await inspectPdf(path, tool, signal))
  const input = inputs[0]
  let args: string[]
  let expectedPages = info[0].pageCount
  switch (request.operation) {
    case 'merge':
      args = ['--empty', '--pages', ...inputs.map(path => `--file=${path}`), '--']
      expectedPages = info.reduce((total, item) => total + item.pageCount, 0)
      break
    case 'keep':
    case 'remove': {
      const ranges = pdfPageRanges(request.pages, expectedPages, request.operation === 'remove')
      args = [input, '--pages', '.', ranges, '--']
      expectedPages = ranges.split(',').reduce((total, part) => {
        const [first, last] = part.split('-').map(Number)
        return total + (last ?? first) - first + 1
      }, 0)
      break
    }
    case 'rotate':
      args = [input, `--rotate=+${request.angle}:${pdfPageRanges(request.pages, expectedPages)}`]
      break
    case 'compress':
      args = [input, '--object-streams=generate', '--recompress-flate', '--compression-level=9']
      if (request.compression === 'images') args.push('--optimize-images', '--jpeg-quality=75')
      break
  }
  const result = await runQpdf(tool, [...args, temporary], signal)
  if (result.code !== 0) {
    if (/write|permission|access is denied|no space/i.test(result.detail)) {
      throw new Error('The PDF could not be saved. Check free space and output folder permissions.')
    }
    throw new Error('The PDF edit could not be completed. Check the source files and retry.')
  }
  let edited = await inspectPdf(temporary, tool, signal)
  if (edited.pageCount !== expectedPages) throw new Error('The edited PDF has an unexpected number of pages.')
  if (request.operation === 'compress' && edited.size >= info[0].size) {
    signal.throwIfAborted()
    await copyFile(input, temporary)
    edited = await inspectPdf(temporary, tool, signal)
    if (edited.size !== info[0].size || edited.pageCount !== expectedPages) {
      throw new Error('The source PDF changed during the edit. Add it again and retry.')
    }
  }
  return {
    pageCount: edited.pageCount,
    size: edited.size,
    sourceSize: request.operation === 'compress' ? info[0].size : undefined,
  }
}
