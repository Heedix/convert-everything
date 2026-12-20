import type { ConversionSettings } from '../shared/contracts'
import type { inspectImage } from '../engine/image'

export type ImageInfo = Awaited<ReturnType<typeof inspectImage>>

export type ImageTask =
  | { operation: 'inspect'; input: string }
  | { operation: 'convert'; input: string; temporary: string; settings: ConversionSettings }

export type WorkerReply =
  | { ok: true; info?: ImageInfo }
  | { ok: false; error: string }
