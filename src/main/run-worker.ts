import { utilityProcess } from 'electron'
import { join } from 'node:path'
import type { ImageInfo, ImageTask, WorkerReply } from './worker-protocol'

export function runWorker(task: Extract<ImageTask, { operation: 'inspect' }>, signal: AbortSignal): Promise<ImageInfo>
export function runWorker(task: Extract<ImageTask, { operation: 'convert' }>, signal: AbortSignal): Promise<void>
export function runWorker(task: ImageTask, signal: AbortSignal): Promise<ImageInfo | void> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const child = utilityProcess.fork(join(__dirname, 'worker.js'), [], { serviceName: 'Convert Everything Image Engine' })
    let reply: WorkerReply | undefined
    const stop = () => { if (child.pid !== undefined) child.kill() }
    signal.addEventListener('abort', stop, { once: true })

    child.once('spawn', () => {
      if (signal.aborted) stop()
      else child.postMessage(task)
    })
    child.once('message', (message: WorkerReply) => {
      reply = message
      stop()
    })
    // On Windows the worker must release its handles before the parent cleans up its file.
    child.once('exit', () => {
      signal.removeEventListener('abort', stop)
      if (signal.aborted) reject(signal.reason)
      else if (!reply) reject(new Error('The image engine stopped before finishing this file.'))
      else if (!reply.ok) reject(new Error(reply.error))
      else if (task.operation === 'inspect' && !reply.info) reject(new Error('The image engine could not identify this file.'))
      else resolve(reply.info)
    })
  })
}
