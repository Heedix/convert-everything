import { spawn } from 'node:child_process'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, open, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { pathToFileURL } from 'node:url'
import { crc32 } from 'node:zlib'
import { SaxesParser, type SaxesTagNS } from 'saxes'
import { openPromise, type Entry, type ZipFile } from 'yauzl'
import type { DocumentInputFormat } from '../shared/contracts'

const mib = 1024 * 1024
const maxPackageBytes = 512 * mib
const odtMime = 'application/vnd.oasis.opendocument.text'
const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
const wordNamespaces = ['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main']
const officeRelationship = ['http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument',
  'http://purl.oclc.org/ooxml/officeDocument/relationships/officeDocument']
const unsupported = 'This package is not a supported DOCX or ODT document.'
const corrupt = 'The document package is damaged, incomplete, or encrypted.'
const missingOffice = 'LibreOffice Writer is required for PDF export. Install LibreOffice and retry.'
class DocumentError extends Error {}

export async function findLibreOffice(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const paths = [env.CONVERT_EVERYTHING_SOFFICE]
  for (const root of [env.ProgramW6432, env.ProgramFiles, env['ProgramFiles(x86)']]) {
    if (root && isAbsolute(root)) paths.push(join(root, 'LibreOffice', 'program', 'soffice.com'), join(root, 'LibreOffice', 'program', 'soffice.exe'))
  }
  for (const candidate of new Set(paths)) {
    if (!candidate || !isAbsolute(candidate) || !/^soffice(?:\.(?:com|exe))?$/i.test(basename(candidate))) continue
    if (await stat(candidate).then(file => file.isFile(), () => false)) return candidate
  }
  return null
}

async function entryBytes(zip: ZipFile, entry: Entry, limit: number, signal: AbortSignal, prefix = false) {
  if (!prefix && entry.uncompressedSize > limit) throw new DocumentError('The document metadata exceeds the supported size limit.')
  const stream = await zip.openReadStreamPromise(entry)
  const chunks: Buffer[] = []
  let length = 0
  for await (const data of stream) {
    signal.throwIfAborted()
    const chunk = Buffer.from(data as Uint8Array)
    if (!prefix && chunk.length + length > limit) throw new DocumentError(corrupt)
    const part = chunk.subarray(0, limit - length)
    chunks.push(part)
    length += part.length
    if (prefix && length === limit) break
  }
  const buffer = Buffer.concat(chunks, length)
  if (length === entry.uncompressedSize && crc32(buffer) !== entry.crc32) throw new DocumentError(corrupt)
  return buffer
}

function visitXml(bytes: Buffer, visit: (tag: SaxesTagNS) => void, firstOnly = false) {
  const encoding = bytes[0] === 0xff || bytes[1] === 0 ? 'utf-16le' : bytes[0] === 0xfe || bytes[0] === 0 ? 'utf-16be' : 'utf-8'
  const parser = new SaxesParser({ xmlns: true })
  const rootRead = Symbol()
  parser.on('doctype', () => { throw new DocumentError(corrupt) })
  parser.on('opentag', tag => {
    visit(tag)
    if (firstOnly) throw rootRead
  })
  try {
    parser.write(new TextDecoder(encoding, { fatal: true }).decode(bytes, { stream: firstOnly })).close()
  } catch (error) {
    if (error !== rootRead) throw error
  }
}

async function documentFormat(zip: ZipFile, entries: Map<string, Entry>, signal: AbortSignal): Promise<DocumentInputFormat> {
  let format: DocumentInputFormat
  let mainPart = ''
  const mime = entries.get('mimetype')
  if (mime) {
    if ((await entryBytes(zip, mime, 256, signal)).toString() !== odtMime) throw new DocumentError(unsupported)
    format = 'odt'
    mainPart = 'content.xml'
  } else {
    const types = entries.get('[Content_Types].xml')
    const rels = entries.get('_rels/.rels')
    if (!types || !rels) throw new DocumentError(unsupported)
    visitXml(await entryBytes(zip, rels, 2 * mib, signal), tag => {
      if (tag.uri !== 'http://schemas.openxmlformats.org/package/2006/relationships' || tag.local !== 'Relationship') return
      if (!officeRelationship.includes(tag.attributes.Type?.value)) return
      if (mainPart || tag.attributes.TargetMode?.value === 'External') throw new DocumentError(corrupt)
      mainPart = decodeURIComponent(tag.attributes.Target?.value ?? '').replace(/^\//, '')
    })
    let wordDocument = false
    visitXml(await entryBytes(zip, types, 2 * mib, signal), tag => {
      if (tag.uri === 'http://schemas.openxmlformats.org/package/2006/content-types' && tag.local === 'Override'
        && tag.attributes.ContentType?.value === wordMime && decodeURIComponent(tag.attributes.PartName?.value ?? '') === '/' + mainPart) wordDocument = true
    })
    if (!wordDocument) throw new DocumentError(unsupported)
    format = 'docx'
  }
  const document = entries.get(mainPart)
  if (!document) throw new DocumentError(corrupt)
  let validRoot = false
  visitXml(await entryBytes(zip, document, 128 * 1024, signal, true), tag => {
    validRoot = format === 'docx'
      ? tag.local === 'document' && wordNamespaces.includes(tag.uri)
      : tag.local === 'document-content' && tag.uri === 'urn:oasis:names:tc:opendocument:xmlns:office:1.0'
  }, true)
  if (!validRoot) throw new DocumentError(corrupt)
  return format
}

export async function inspectDocument(path: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const file = await stat(path).catch(() => { throw new DocumentError('The selected document could not be read.') })
  if (!file.isFile()) throw new DocumentError('Choose a document file.')
  if (file.size > maxPackageBytes) throw new DocumentError('The document exceeds the 512 MiB input limit.')
  let zip: ZipFile | undefined
  try {
    zip = await openPromise(path, { lazyEntries: true, autoClose: false, strictFileNames: true })
    if (zip.entryCount > 16_384) throw new DocumentError('The document contains too many package entries.')
    const entries = new Map<string, Entry>()
    let uncompressed = 0
    let directoryBytes = 0
    for await (const entry of zip.eachEntry()) {
      signal.throwIfAborted()
      uncompressed += entry.uncompressedSize
      directoryBytes += 46 + entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength
      if (uncompressed > 1024 * mib || directoryBytes > 16 * mib) throw new DocumentError('The expanded document exceeds the supported size limit.')
      if (entries.has(entry.fileName) || entry.isEncrypted()) throw new DocumentError(corrupt)
      entries.set(entry.fileName, entry)
    }
    return { format: await documentFormat(zip, entries, signal), size: file.size, width: null, height: null }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof DocumentError) throw error
    throw new DocumentError(corrupt)
  } finally { zip?.close() }
}

const officeSettings = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="DisableActiveContent" oor:op="fuse"><value>true</value></prop>
    <prop oor:name="BlockUntrustedRefererLinks" oor:op="fuse"><value>true</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Writer/Content/Update">
    <prop oor:name="Link" oor:op="fuse"><value>2</value></prop>
  </item>
</oor:items>`

async function runOffice(soffice: string, profile: string, scratch: string, document: string, signal: AbortSignal) {
  signal.throwIfAborted()
  if (!isAbsolute(soffice)) throw new DocumentError(missingOffice)
  const deadline = AbortSignal.timeout(180_000)
  const lifetime = AbortSignal.any([signal, deadline])
  const args = ['-env:UserInstallation=' + pathToFileURL(profile).href, '--headless', '--nologo', '--nodefault', '--norestore',
    '--convert-to', 'pdf:writer_pdf_Export', '--outdir', scratch, document]
  const child = spawn(soffice, args, {
    cwd: scratch, shell: false, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, TEMP: scratch, TMP: scratch, TMPDIR: scratch }
  })
  let stopped: Promise<void> | undefined
  const cancel = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    if (process.platform !== 'win32') { child.kill('SIGKILL'); return }
    // The Windows launcher waits for a separate soffice.bin. Terminate only
    // the process tree that owns this job's private UserInstallation.
    const program = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
    stopped = new Promise<void>(done => {
      const killer = spawn(program, ['/PID', String(child.pid), '/T', '/F'], { shell: false, windowsHide: true, stdio: 'ignore' })
      killer.once('error', () => child.kill('SIGKILL'))
      killer.once('close', code => { if (code !== 0) child.kill('SIGKILL'); done() })
    })
  }
  lifetime.addEventListener('abort', cancel, { once: true })
  try {
    const code = await new Promise<number | null>((done, fail) => {
      child.once('error', () => fail(new DocumentError(missingOffice)))
      child.once('close', done)
    })
    await stopped
    signal.throwIfAborted()
    if (deadline.aborted) throw new DocumentError('LibreOffice timed out after three minutes. Check that the document opens in Writer without a prompt.')
    if (code !== 0) throw new DocumentError('LibreOffice could not export this document. Check that it opens in Writer.')
  } finally { lifetime.removeEventListener('abort', cancel) }
}

async function verifyPdf(path: string) {
  const file = await open(path, 'r').catch(() => { throw new DocumentError('LibreOffice produced no PDF. Check that Writer can open the document without a password.') })
  const invalid = 'LibreOffice produced an incomplete PDF.'
  try {
    const { size } = await file.stat()
    const head = Buffer.alloc(9)
    const tail = Buffer.alloc(Math.min(size, 4096))
    await file.read(head, 0, head.length, 0)
    await file.read(tail, 0, tail.length, size - tail.length)
    const end = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(tail.toString('latin1'))
    const offset = Number(end?.[1])
    if (!/^%PDF-\d\.\d/.test(head.toString('latin1')) || !Number.isSafeInteger(offset) || offset < head.length || offset >= size) throw new DocumentError(invalid)
    const xref = Buffer.alloc(64)
    await file.read(xref, 0, xref.length, offset)
    if (!/^(?:xref\s|\d+\s+\d+\s+obj\b)/.test(xref.toString('latin1'))) throw new DocumentError(invalid)
  } finally { await file.close() }
}

export async function encodeDocument(input: string, temporary: string, source: DocumentInputFormat, soffice: string, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted()
  if (source !== 'docx' && source !== 'odt') throw new DocumentError(unsupported)
  const parent = resolve(tmpdir())
  const scratch = await mkdtemp(join(parent, 'convert-everything-doc-'))
  try {
    const document = join(scratch, 'source.' + source)
    const profile = join(scratch, 'profile')
    const user = join(profile, 'user')
    await mkdir(user, { recursive: true })
    await writeFile(join(user, 'registrymodifications.xcu'), officeSettings)
    // A snapshot preserves the extension expected by Writer and ensures the
    // validated package is still the exact document passed to the converter.
    const file = await stat(input)
    if (!file.isFile() || file.size > maxPackageBytes) throw new DocumentError('Choose a document file up to 512 MiB.')
    await pipeline(createReadStream(input, { start: 0, end: Math.max(0, file.size - 1) }), createWriteStream(document, { flags: 'wx' }), { signal })
    const info = await inspectDocument(document, signal)
    if (info.format !== source) throw new DocumentError('The document format changed. Remove the file and add it again.')
    await runOffice(soffice, profile, scratch, document, signal)
    const pdf = join(scratch, 'source.pdf')
    await verifyPdf(pdf)
    await pipeline(createReadStream(pdf), createWriteStream(temporary), { signal })
  } finally {
    if (dirname(scratch) === parent && basename(scratch).startsWith('convert-everything-doc-')) {
      await rm(scratch, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 })
    }
  }
}
