import { encodeImage, inspectImage } from '../engine/image'
import type { ImageTask, WorkerReply } from './worker-protocol'

const port = process.parentPort

port.on('message', async ({ data }: { data: ImageTask }) => {
  let reply: WorkerReply
  try {
    if (data.operation === 'inspect') {
      reply = { ok: true, info: await inspectImage(data.input) }
    } else {
      await encodeImage(data.input, data.temporary, data.settings)
      reply = { ok: true }
    }
  } catch (error) {
    reply = { ok: false, error: error instanceof Error ? error.message : 'Image processing failed.' }
  }
  port.postMessage(reply)
})
