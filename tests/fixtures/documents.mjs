import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'

// Small, uncompressed test packages. The ODT mimetype must be the first entry.
export function zipParts(parts) {
  const contents = []
  const directory = []
  let offset = 0
  for (const [name, content] of Object.entries(parts)) {
    const data = Buffer.from(content)
    const filename = Buffer.from(name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(filename.length, 26)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50)
    central.writeUInt16LE(20, 4)
    local.copy(central, 6, 4, 30)
    central.writeUInt32LE(offset, 42)
    directory.push(central, filename)
    contents.push(local, filename, data)
    offset += local.length + filename.length + data.length
  }
  const entries = Buffer.concat(directory)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(entries.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...contents, entries, end])
}

const odf = 'urn:oasis:names:tc:opendocument:xmlns:'
const odtType = 'application/vnd.oasis.opendocument.text'
const ooxml = 'http://schemas.openxmlformats.org'
const rel = ooxml + '/officeDocument/2006/relationships'

export async function writeDocumentFixtures(folder) {
  const png = await sharp({ create: { width: 36, height: 24, channels: 3, background: '#2069a4' } }).png().toBuffer()
  const docx = join(folder, 'Sample report.docx')
  const drawing = `<w:drawing><wp:inline><wp:extent cx="548640" cy="365760"/><wp:docPr id="1" name="Blue rectangle"/>
    <a:graphic><a:graphicData uri="${ooxml}/drawingml/2006/picture"><pic:pic>
    <pic:nvPicPr><pic:cNvPr id="1" name="rectangle.png"/><pic:cNvPicPr/></pic:nvPicPr>
    <pic:blipFill><a:blip r:embed="image1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
    <pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="548640" cy="365760"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
    </pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`
  const text = value => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`
  const row = cells => `<w:tr>${cells.map(value => '<w:tc>' + text(value) + '</w:tc>').join('')}</w:tr>`
  await writeFile(docx, zipParts({
    '[Content_Types].xml': `<Types xmlns="${ooxml}/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="png" ContentType="image/png"/>
      <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${ooxml}/package/2006/relationships"><Relationship Id="main" Type="${rel}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/_rels/document.xml.rels': `<Relationships xmlns="${ooxml}/package/2006/relationships"><Relationship Id="image1" Type="${rel}/image" Target="media/rectangle.png"/></Relationships>`,
    'word/document.xml': `<w:document xmlns:w="${ooxml}/wordprocessingml/2006/main" xmlns:a="${ooxml}/drawingml/2006/main"
      xmlns:wp="${ooxml}/drawingml/2006/wordprocessingDrawing" xmlns:r="${rel}" xmlns:pic="${ooxml}/drawingml/2006/picture"><w:body>
      ${text('Document conversion sample')}<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="2000"/></w:tblGrid>
      ${row(['Item', 'Quantity'])}${row(['Apples', '3'])}</w:tbl><w:p><w:r>${drawing}</w:r></w:p>
      <w:p><w:pPr><w:pageBreakBefore/></w:pPr><w:r><w:t>Second page</w:t></w:r></w:p>
      <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`,
    'word/media/rectangle.png': png
  }))
  const odt = join(folder, 'Sample report.odt')
  const odtRow = cells => `<table:table-row>${cells.map(value => `<table:table-cell office:value-type="string"><text:p>${value}</text:p></table:table-cell>`).join('')}</table:table-row>`
  await writeFile(odt, zipParts({
    mimetype: odtType,
    'content.xml': `<office:document-content xmlns:office="${odf}office:1.0" xmlns:text="${odf}text:1.0" xmlns:style="${odf}style:1.0"
      xmlns:table="${odf}table:1.0" xmlns:fo="${odf}xsl-fo-compatible:1.0" xmlns:draw="${odf}drawing:1.0"
      xmlns:svg="${odf}svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" office:version="1.3">
      <office:automatic-styles><style:style style:name="PageTwo" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style></office:automatic-styles>
      <office:body><office:text><text:p>Document conversion sample</text:p><table:table table:name="Inventory"><table:table-column table:number-columns-repeated="2"/>
      ${odtRow(['Item', 'Quantity'])}${odtRow(['Apples', '3'])}</table:table>
      <text:p><draw:frame draw:name="Blue rectangle" text:anchor-type="as-char" svg:width="0.6in" svg:height="0.4in">
      <draw:image xlink:href="Pictures/rectangle.png" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/></draw:frame></text:p>
      <text:p text:style-name="PageTwo">Second page</text:p></office:text></office:body></office:document-content>`,
    'Pictures/rectangle.png': png,
    'META-INF/manifest.xml': `<manifest:manifest xmlns:manifest="${odf}manifest:1.0" manifest:version="1.3">
      <manifest:file-entry manifest:full-path="/" manifest:media-type="${odtType}"/>
      <manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/>
      <manifest:file-entry manifest:full-path="Pictures/rectangle.png" manifest:media-type="image/png"/></manifest:manifest>`
  }))
  return { docx, odt }
}
