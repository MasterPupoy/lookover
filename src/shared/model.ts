import type { Tiling } from './tiling'

export const roleColours = ['#82bdff', '#ffb37a', '#c9b3ff', '#7fdcaa', '#ff9fc6', '#f2d675'] as const
export type RoleColour = typeof roleColours[number]

export interface Pane {
  id: string
  label: string
  startUrl: string
  session: string
  width: number | 'fill'
  context: string
  colour: RoleColour
}
export interface Box { x: number; y: number; width: number; height: number }
export interface Selection {
  url: string
  title: string
  selector: string
  tag: string
  text?: string
  attrs?: Record<string, string>
  bbox: Box
  viewport: { width: number; height: number }
  timestamp: string
}
export interface PaneSnapshot { id: string; label: string; context: string }
export interface ExportPane extends PaneSnapshot { findingIds: string[] }
export interface FindingFilter {
  paneId?: string
  archive: 'active' | 'archived' | 'all'
  status: 'unsent' | 'sent' | 'all'
  kind: 'element' | 'general' | 'all'
  query: string
}
interface FindingBase {
  id: string
  note: string
  timestamp: string
  exportedAt?: string
  archivedAt?: string
  paneSnapshot?: PaneSnapshot
}
export interface ElementFinding extends Selection, FindingBase {
  kind: 'element'
  paneId: string
  role: string
  screenshot: string
}
export interface GeneralFinding extends FindingBase {
  kind: 'general'
  paneId?: string
  role?: string
}
export type Finding = ElementFinding | GeneralFinding
export interface ChromeState {
  sidebarHidden: boolean
  topBarHidden: boolean
  toolbarsHidden: boolean
  zen: boolean
  keyboardShortcuts: boolean
  workspaceShortcuts: boolean
  workspaceChord: string
  pickByLetter: boolean
}
export const chromeShortcuts: Readonly<Partial<Record<string, 'sidebarHidden' | 'topBarHidden' | 'toolbarsHidden' | 'zen'>>> = {
  f: 'sidebarHidden', t: 'topBarHidden', b: 'toolbarsHidden', enter: 'zen'
}
export interface AppState {
  revision: number
  panes: Pane[]
  findings: Finding[]
  sensitivePaths: string[]
  lastExport: string | null
  chrome: ChromeState
  tiling: Tiling
}
export type ReviewEvent =
  | { kind: 'state'; state: AppState }
  | { kind: 'notice'; message: string }
  | { kind: 'toggleChrome'; key: Exclude<keyof ChromeState, 'workspaceChord'> }
  | { kind: 'workspaceMode'; active: boolean; paneId?: string }
  | { kind: 'workspaceKey'; key: string }
export type LinkAction = 'pane' | 'here' | 'external'
export interface ReviewAPI {
  load(): Promise<{ state: AppState; guestPreload: string; userData: string }>
  savePanes(panes: Pane[], revision: number, tiling?: Tiling): Promise<AppState>
  saveChrome(chrome: ChromeState): Promise<AppState>
  saveTiling(tiling: Tiling, revision: number): Promise<AppState>
  workspaceSize(width: number, height: number): Promise<void>
  setWorkspaceMode(active: boolean): Promise<void>
  recordWorkspaceChord(active: boolean): Promise<void>
  associateGuest(paneId: string, guestId: number): Promise<void>
  openLink(paneId: string, url: string, action: LinkAction): Promise<AppState>
  saveSensitivePaths(paths: string[]): Promise<AppState>
  capture(paneId: string, guestId: number, selection: Selection): Promise<AppState>
  editFinding(id: string, note: string): Promise<AppState>
  addGeneralNote(note: string, paneId?: string): Promise<AppState>
  deleteFinding(id: string): Promise<AppState>
  archiveFindings(ids: string[]): Promise<AppState>
  archiveAllSent(): Promise<AppState>
  restoreFindings(ids: string[]): Promise<AppState>
  deleteArchivedFindings(ids: string[]): Promise<AppState>
  exportBatch(ids?: string[]): Promise<AppState>
  copyForAgent(ids?: string[]): Promise<AppState>
  copyFinding(id: string): Promise<void>
  onEvent(listener: (event: ReviewEvent) => void): () => void
  copyExportPath(): Promise<void>
}
