const { contextBridge, ipcRenderer, webUtils } = require('electron')

const SEP = process.platform === 'win32' ? '\\' : '/'
const ROOT = /^(?:[a-zA-Z]:[\\/]?|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]?|[\\/])/

function rootOf(filePath) {
  const match = filePath.match(ROOT)
  return match ? match[0] : ''
}

function normalize(filePath) {
  const root = rootOf(filePath)
  const parts = []
  for (const part of filePath.slice(root.length).split(/[\\/]+/)) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return root.replace(/[\\/]/g, SEP) + parts.join(SEP)
}

function dirname(filePath) {
  const root = rootOf(filePath)
  const rest = filePath.slice(root.length)
  const index = Math.max(rest.lastIndexOf('/'), rest.lastIndexOf('\\'))
  if (index < 0) return root || '.'
  return root + rest.slice(0, index)
}

function joinPath(dir, relative) {
  return normalize(ROOT.test(relative) ? relative : `${dir}${SEP}${relative}`)
}

function fileUrl(filePath) {
  const slashed = filePath.replace(/\\/g, '/').replace(/(.)\/+$/, '$1')
  const encoded = slashed
    .split('/')
    .map((segment, index) => (index === 0 && /^[a-zA-Z]:$/.test(segment) ? segment : encodeURIComponent(segment)))
    .join('/')
  if (slashed.startsWith('//')) return `file:${encoded}`
  return slashed.startsWith('/') ? `file://${encoded}` : `file:///${encoded}`
}

async function invoke(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args)
  } catch (error) {
    throw new Error(error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
  }
}

contextBridge.exposeInMainWorld('ez', {
  platform: process.platform,
  open: () => invoke('open'),
  read: (path) => invoke('read', path),
  save: (path, text) => invoke('save', path, text),
  saveAs: (text, currentPath) => invoke('save-as', text, currentPath),
  confirmUnsaved: (name) => invoke('confirm-unsaved', name),
  saveFailed: (name, message) => invoke('save-failed', name, message),
  changedOnDisk: (path) => invoke('changed-on-disk', path),
  confirmOverwrite: (name, leaving) => invoke('confirm-overwrite', name, Boolean(leaving)),
  showError: (title, message) => invoke('show-error', title, message),
  setDocState: ({ path, dirty }) => ipcRenderer.send('set-doc-state', { path: path || null, dirty: Boolean(dirty) }),
  closeWindow: () => ipcRenderer.send('close-window'),
  onBeforeClose: (callback) => ipcRenderer.on('before-close', () => callback()),
  onMenu: (callback) => ipcRenderer.on('menu', (event, command) => callback(command)),
  onOpenFile: (callback) => ipcRenderer.on('open-file', (event, file) => callback(file)),
  ready: () => ipcRenderer.send('ready'),
  getSettings: () => invoke('get-settings'),
  setSettings: (partial) => ipcRenderer.send('set-settings', partial),
  openExternal: (url) => ipcRenderer.send('open-external', String(url)),
  pathForFile: (file) => webUtils.getPathForFile(file),
  dirname,
  joinPath,
  fileUrl,
})
