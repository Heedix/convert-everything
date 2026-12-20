import { writeFile } from 'node:fs/promises'

// Small, self-contained PDFs with recognizable page content and uncompressed streams.
export async function writePdfFixture(path, labels, withImage = false) {
  const imageId = 4 + labels.length * 2
  const imageResources = withImage ? ` /XObject << /Im1 ${imageId} 0 R >>` : ''
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${labels.length} /Kids [${labels.map((_, index) => `${4 + 2 * index} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  for (const [index, label] of labels.entries()) {
    const stream =
      '0.25 0.18 0.55 rg 34 214 252 8 re f\n' +
      `BT /F1 23 Tf 34 174 Td (${label}) Tj ET\n` +
      '0.86 0.83 0.94 rg 34 127 252 12 re f\n'.repeat(96) +
      (withImage ? 'q 180 0 0 96 34 20 cm /Im1 Do Q\n' : '')
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 256] /Resources << /Font << /F1 3 0 R >>${imageResources} >> /Contents ${5 + 2 * index} 0 R >>`)
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`)
  }
  if (withImage) {
    const width = 192
    const height = 160
    const pixels = Buffer.alloc(width * height * 3)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const offset = (y * width + x) * 3
        pixels[offset] = 30 + x
        pixels[offset + 1] = 35 + y
        pixels[offset + 2] = 155
      }
    }
    const stream = pixels.toString('hex') + '>\n'
    objects.push(`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length ${stream.length} >>\nstream\n${stream}endstream`)
  }
  let contents = '%PDF-1.4\n'
  const offsets = [0]
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(contents))
    contents += `${index + 1} 0 obj\n${object}\nendobj\n`
  }
  const xref = Buffer.byteLength(contents)
  contents += `xref\n0 ${offsets.length}\n0000000000 65535 f \n` +
    offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  await writeFile(path, contents)
}
