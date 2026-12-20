import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { DEFAULT_SETTINGS, validSettings, type ConversionSettings } from '../shared/contracts'

export class Preferences {
  private pending: Promise<void> = Promise.resolve()
  private file: string

  constructor(private directory: string, private previousFile?: string) {
    this.file = join(directory, 'preferences.json')
  }

  static forDesktop(userData: string, appData: string, customProfile: boolean): Preferences {
    const defaultProfile = join(appData, 'Convert Everything')
    const previousFile = !customProfile && relative(defaultProfile, userData) === ''
      ? join(appData, 'FormatDock', 'preferences.json')
      : undefined
    return new Preferences(userData, previousFile)
  }

  async read(): Promise<ConversionSettings> {
    try {
      const contents = await readFile(this.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT' && this.previousFile) return readFile(this.previousFile, 'utf8')
        throw error
      })
      const value: unknown = JSON.parse(contents)
      if (validSettings(value)) return value
    } catch {
      // A first launch or unreadable preferences file starts with the defaults.
    }
    return { ...DEFAULT_SETTINGS }
  }

  write(settings: ConversionSettings): Promise<void> {
    const next = this.pending.then(async () => {
      await mkdir(this.directory, { recursive: true })
      const temporary = join(this.directory, `preferences-${randomUUID()}.tmp`)
      try {
        await writeFile(temporary, JSON.stringify(settings), { flag: 'wx' })
        await rename(temporary, this.file)
      } finally {
        await rm(temporary, { force: true })
      }
    })
    this.pending = next.catch(() => {})
    return next
  }

  flush(): Promise<void> { return this.pending }
}
