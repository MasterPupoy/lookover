import { contextBridge, ipcRenderer } from 'electron'
import type { ReviewAPI, ReviewEvent } from '../shared/model'

const api: ReviewAPI = {
  load: () => ipcRenderer.invoke('review:load'),
  savePanes: (panes, revision, tiling) => ipcRenderer.invoke('review:panes', panes, revision, tiling),
  saveChrome: chrome => ipcRenderer.invoke('review:chrome', chrome),
  saveTiling: (tiling, revision) => ipcRenderer.invoke('review:tiling', tiling, revision),
  workspaceSize: (width, height) => ipcRenderer.invoke('review:workspace-size', width, height),
  setWorkspaceMode: active => ipcRenderer.invoke('review:workspace-mode', active),
  recordWorkspaceChord: active => ipcRenderer.invoke('review:record-workspace-chord', active),
  associateGuest: (paneId, guestId) => ipcRenderer.invoke('review:associate', paneId, guestId),
  openLink: (paneId, url, action) => ipcRenderer.invoke('review:open-link', paneId, url, action),
  saveSensitivePaths: paths => ipcRenderer.invoke('review:sensitive', paths),
  capture: (paneId, guestId, selection) => ipcRenderer.invoke('review:capture', paneId, guestId, selection),
  editFinding: (id, note) => ipcRenderer.invoke('review:edit', id, note),
  addGeneralNote: (note, paneId) => ipcRenderer.invoke('review:general', note, paneId),
  deleteFinding: id => ipcRenderer.invoke('review:delete', id),
  archiveFindings: ids => ipcRenderer.invoke('review:archive', ids),
  archiveAllSent: () => ipcRenderer.invoke('review:archive-all-sent'),
  restoreFindings: ids => ipcRenderer.invoke('review:restore', ids),
  deleteArchivedFindings: ids => ipcRenderer.invoke('review:delete-archived', ids),
  exportBatch: ids => ipcRenderer.invoke('review:export', ids),
  copyForAgent: ids => ipcRenderer.invoke('review:copy-agent', ids),
  copyFinding: id => ipcRenderer.invoke('review:copy-finding', id),
  onEvent: listener => {
    const handler = (_: Electron.IpcRendererEvent, event: ReviewEvent): void => listener(event)
    ipcRenderer.on('review:event', handler)
    return () => { ipcRenderer.removeListener('review:event', handler) }
  },
  copyExportPath: () => ipcRenderer.invoke('review:copy')
}
contextBridge.exposeInMainWorld('review', api)
