import { getDocument, PDFWorker } from 'pdfjs-dist'
import type { PdfPreviewAsset } from '../shared/contracts'
import workerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'

class LocalPreviewAssets {
  fetch({ kind, filename }: { kind: PdfPreviewAsset; filename: string }) {
    return window.convertEverything.readPdfPreviewAsset(kind, filename)
  }
}

export function renderPdfDocument(data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }))
  const port = new Worker(url, { type: 'module', name: 'PDF preview' })
  const worker = PDFWorker.create({ port })
  const task = getDocument({
    data,
    worker,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    maxImageSize: 32_000_000,
    BinaryDataFactory: LocalPreviewAssets,
  })
  return {
    promise: task.promise,
    destroy() {
      void task.destroy().catch(() => {}).finally(() => {
        worker.destroy()
        port.terminate()
        URL.revokeObjectURL(url)
      })
    },
  }
}
