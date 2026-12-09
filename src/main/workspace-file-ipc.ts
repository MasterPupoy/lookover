import { dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, unlink } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { z } from 'zod'
import type { AppState, WorkspaceFileResult } from '../shared/model'
import { workspaceFileFields } from '../shared/schema'
import { encodeWorkspaceFile, MAX_FILE_BYTES, MAX_PNG_BYTES, parseWorkspaceFile, prepareWorkspaceFile, prepareWorkspaceImport, previewWorkspaceFile, WorkspaceFileError, workspaceFileName, type ParsedWorkspaceFile } from './workspace-file'

const filters = [{ name: 'Lookover workspace files', extensions: ['lookover'] }]
const exportArgs = z.tuple([z.strictObject({ kind: z.enum(['workspace', 'folder']), id: workspaceFileFields.id }), z.boolean()])
const importArgs = z.tuple([z.uuid(), workspaceFileFields.id.nullable()])
const previewLifetime = 10 * 60 * 1000

type Handle = (channel: string, action: (...args: unknown[]) => Promise<unknown>) => void
interface FileOperations {
  host: () => BrowserWindow
  state: () => AppState
  save: (next: AppState) => Promise<AppState>
  publish: (state: AppState) => void
  captureDir: string
  version: string
}

async function readBounded(path: string, limit: number, label: string, followLink: boolean): Promise<Uint8Array> {
  try {
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | (followLink ? 0 : constants.O_NOFOLLOW))
    try {
      const stat = await file.stat()
      if (!stat.isFile()) throw new Error()
      if (stat.size > limit) throw new WorkspaceFileError(`${label} exceeds ${limit / (1024 * 1024)} MiB.`)
      const bytes = Buffer.allocUnsafe(stat.size)
      for (let offset = 0; offset < bytes.length;) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) throw new Error()
        offset += bytesRead
      }
      if ((await file.stat()).size !== stat.size) throw new Error()
      return bytes
    } finally { await file.close() }
  } catch (error) {
    if (error instanceof WorkspaceFileError) throw error
    throw new WorkspaceFileError(`${label} could not be read.`)
  }
}

// The cleanup list contains only files this operation actually created.
async function writeNewFile(path: string, bytes: Uint8Array, cleanup: string[]): Promise<void> {
  const file = await open(path, 'wx', 0o600)
  cleanup.push(path)
  try { await file.writeFile(bytes) } finally { await file.close() }
}

async function result<T>(action: () => Promise<T>, fallback: string): Promise<WorkspaceFileResult<T>> {
  try { return { ok: true, value: await action() } }
  catch (error) { return { ok: false, error: error instanceof WorkspaceFileError ? error.message : fallback } }
}

export function registerWorkspaceFiles(handle: Handle, { host, state, save, publish, captureDir, version }: FileOperations): void {
  let pending: { token: string; parsed: ParsedWorkspaceFile; droppedTags: string } | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  function clearPreview(): void {
    pending = undefined
    clearTimeout(expiry)
  }

  handle('review:workspace-file:export', (...args) => result(async () => {
    const [scope, includeFindings] = exportArgs.parse(args)
    const { file, captures } = prepareWorkspaceFile(state(), scope, includeFindings, version, new Date().toISOString())
    const name = workspaceFileName(file)
    const suggested = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80).replace(/[. ]+$/, '') || 'Workspace'
    const choice = await dialog.showSaveDialog(host(), { title: 'Export Lookover workspace file', defaultPath: `${suggested}.lookover`, filters })
    if (choice.canceled || !choice.filePath) return null
    if (extname(choice.filePath).toLowerCase() !== '.lookover') throw new WorkspaceFileError('Choose a file name ending in .lookover.')
    const bytes = await encodeWorkspaceFile(file, captures, filename => readBounded(join(captureDir, filename), MAX_PNG_BYTES, 'A finding screenshot', false))
    const temp = join(dirname(choice.filePath), `.lookover-${randomUUID()}.tmp`)
    const cleanup: string[] = []
    try {
      await writeNewFile(temp, bytes, cleanup)
      await rename(temp, choice.filePath)
    } catch (error) {
      await Promise.allSettled(cleanup.map(path => unlink(path)))
      throw error
    }
    return choice.filePath
  }, 'The workspace file could not be saved.'))

  handle('review:workspace-file:preview', (...args) => result(async () => {
    z.tuple([]).parse(args)
    clearPreview()
    const choice = await dialog.showOpenDialog(host(), { title: 'Import Lookover workspace file', properties: ['openFile'], filters })
    if (choice.canceled || !choice.filePaths[0]) return null
    const parsed = parseWorkspaceFile(await readBounded(choice.filePaths[0], MAX_FILE_BYTES, 'The workspace file', true))
    const token = randomUUID()
    const preview = previewWorkspaceFile(state(), parsed, token)
    pending = { token, parsed, droppedTags: JSON.stringify(preview.droppedTags) }
    expiry = setTimeout(clearPreview, previewLifetime)
    expiry.unref()
    return preview
  }, 'The workspace file could not be opened.'))

  handle('review:workspace-file:commit', (...args) => result(async () => {
    const [token, destination] = importArgs.parse(args)
    if (!pending || pending.token !== token) throw new WorkspaceFileError('This preview expired. Choose the file again.')
    // The shell's serialized handlers hold the state snapshot through save.
    const { next, captures, name, droppedTags } = prepareWorkspaceImport(state(), pending.parsed, destination, randomUUID, new Date().toISOString())
    // The reviewer approved a specific list of dropped tags; never drop a different set silently.
    if (JSON.stringify(droppedTags) !== pending.droppedTags) throw new WorkspaceFileError('Your tags changed since the preview. Choose the file again.')
    const cleanup: string[] = []
    let saved: AppState
    try {
      for (const [filename, bytes] of captures) await writeNewFile(join(captureDir, filename), bytes, cleanup)
      saved = await save(next)
    } catch (error) {
      await Promise.allSettled(cleanup.map(path => unlink(path)))
      throw error
    }
    clearPreview()
    publish(saved)
    return name
  }, 'The workspace could not be imported. Nothing was added to the Library.'))
}
