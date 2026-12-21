const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, screen, session, shell } = require('electron')
const fs = require('fs')
const path = require('path')

const APP_NAME = 'EZ-Markdown'
const MARKDOWN_EXTENSIONS = ['md', 'markdown', 'mdown', 'mkd', 'mkdn', 'mdwn', 'mdx', 'rmd', 'qmd', 'txt']
const FILE_FILTERS = [
  { name: 'Markdown', extensions: MARKDOWN_EXTENSIONS },
  { name: 'All Files', extensions: ['*'] },
]
const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:']
const RENDERER_INDEX = path.join(__dirname, '..', '..', 'out', 'renderer', 'index.html')
const DEV_ICON = path.join(__dirname, '..', '..', 'build', 'icon.png')

const DEFAULT_FORMAT = { eol: '\n', encoding: 'utf8', bom: false }
const BOMS = { utf8: [0xEF, 0xBB, 0xBF], utf16le: [0xFF, 0xFE] }

const windowStates = new WeakMap()
const formatByPath = new Map()
let settings = {}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json')
}

function loadSettings() {
  try {
    settings = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))
  } catch {
    settings = {}
  }
}

function updateSettings(partial) {
  if (!partial || typeof partial !== 'object') return
  settings = { ...settings, ...partial }
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true })
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2))
  } catch {}
}

function backgroundColor() {
  return nativeTheme.shouldUseDarkColors ? '#1e1e1e' : '#ffffff'
}

function pathKey(filePath) {
  const resolved = path.resolve(filePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function startsWithBom(buffer, encoding) {
  return BOMS[encoding].every((byte, index) => buffer[index] === byte)
}

function strictUtf8(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function decode(buffer) {
  if (startsWithBom(buffer, 'utf16le')) {
    return { text: buffer.toString('utf16le', 2), encoding: 'utf16le', bom: true }
  }
  const bom = startsWithBom(buffer, 'utf8')
  const text = strictUtf8(buffer.subarray(bom ? 3 : 0))
  if (text === null || text.includes('\0')) {
    throw new Error('This file is not UTF-8 or UTF-16 text, so it was not opened.')
  }
  return { text, encoding: 'utf8', bom }
}

function encode(text, { encoding, bom }) {
  const prefix = Buffer.from(bom ? BOMS[encoding] : [])
  return Buffer.concat([prefix, Buffer.from(text, encoding)])
}

async function readDocument(filePath) {
  const { text, encoding, bom } = decode(await fs.promises.readFile(filePath))
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  formatByPath.set(pathKey(filePath), { eol, encoding, bom })
  return { path: filePath, text: text.replace(/\r\n/g, '\n') }
}

async function writeInPlace(filePath, data) {
  let handle
  try {
    handle = await fs.promises.open(filePath, 'r+')
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    await fs.promises.writeFile(filePath, data)
    return
  }
  try {
    await handle.truncate(0)
    await handle.writeFile(data)
  } finally {
    await handle.close()
  }
}

async function writeDocument(filePath, text, fallbackFormat = DEFAULT_FORMAT) {
  const format = formatByPath.get(pathKey(filePath)) || fallbackFormat
  const content = format.eol === '\r\n' ? text.replace(/\r?\n/g, '\r\n') : text
  await writeInPlace(filePath, encode(content, format))
  formatByPath.set(pathKey(filePath), format)
}

async function diskStamp(filePath) {
  try {
    const { mtimeMs, size } = await fs.promises.stat(filePath)
    return { key: pathKey(filePath), mtimeMs, size }
  } catch {
    return null
  }
}

async function rememberStamp(state, filePath) {
  if (state) state.stamp = await diskStamp(filePath)
}

async function changedOnDisk(state, filePath) {
  const known = state && state.stamp
  if (!known || known.key !== pathKey(filePath)) return false
  const current = await diskStamp(filePath)
  return Boolean(current) && (current.mtimeMs !== known.mtimeMs || current.size !== known.size)
}

async function readForWindow(state, filePath) {
  const file = await readDocument(filePath)
  await rememberStamp(state, filePath)
  return file
}

async function askSavePath(win, defaultPath) {
  const result = await dialog.showSaveDialog(win, { defaultPath, filters: FILE_FILTERS })
  return result.canceled || !result.filePath ? null : result.filePath
}

function fileFromArgv(argv, cwd) {
  for (const arg of argv.slice(1)) {
    if (!arg || arg.startsWith('-')) continue
    const candidate = path.resolve(cwd, arg)
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {}
  }
  return null
}

function isRemoteFileUrl(url) {
  if (!URL.canParse(url)) return false
  const { protocol, hostname, pathname } = new URL(url)
  if (protocol !== 'file:') return false
  return (hostname !== '' && hostname !== 'localhost') || /^\/(\/|%5c)/i.test(pathname)
}

function openExternal(url) {
  if (!URL.canParse(url) || !EXTERNAL_PROTOCOLS.includes(new URL(url).protocol)) return
  shell.openExternal(url).catch(() => {})
}

function isVisibleOnScreen(bounds) {
  return screen.getAllDisplays().some(({ workArea }) =>
    bounds.x < workArea.x + workArea.width &&
    bounds.x + bounds.width > workArea.x &&
    bounds.y < workArea.y + workArea.height &&
    bounds.y + bounds.height > workArea.y)
}

function initialBounds(isFirstWindow) {
  const saved = settings.bounds
  const bounds = { width: 1200, height: 800 }
  if (!saved || !saved.width || !saved.height) return bounds
  bounds.width = saved.width
  bounds.height = saved.height
  if (isFirstWindow && isVisibleOnScreen(saved)) {
    bounds.x = saved.x
    bounds.y = saved.y
  }
  return bounds
}

function windowTitle(state) {
  const name = state.path ? path.basename(state.path) : 'Untitled'
  return `${name}${state.dirty ? ' *' : ''} - ${APP_NAME}`
}

function stateFor(event) {
  const win = BrowserWindow.fromWebContents(event.sender)
  return { win, state: win ? windowStates.get(win) : null }
}

function createWindow(filePath = null) {
  const isFirstWindow = BrowserWindow.getAllWindows().length === 0
  const win = new BrowserWindow({
    ...initialBounds(isFirstWindow),
    minWidth: 640,
    minHeight: 400,
    show: false,
    title: `Untitled - ${APP_NAME}`,
    autoHideMenuBar: true,
    backgroundColor: backgroundColor(),
    icon: !app.isPackaged && fs.existsSync(DEV_ICON) ? DEV_ICON : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  const state = { path: null, dirty: false, allowClose: false, pendingFile: filePath, stamp: null }
  windowStates.set(win, state)

  win.once('ready-to-show', () => {
    if (isFirstWindow && settings.maximized) win.maximize()
    win.show()
  })

  win.on('page-title-updated', (event) => event.preventDefault())

  win.on('close', (event) => {
    if (state.dirty && !state.allowClose) {
      event.preventDefault()
      win.webContents.send('before-close')
      return
    }
    updateSettings({ bounds: win.getNormalBounds(), maximized: win.isMaximized() })
  })

  win.on('query-session-end', (event) => {
    if (!state.dirty) return
    event.preventDefault()
    win.webContents.send('before-close')
  })

  win.on('session-end', () => {
    if (state.dirty) win.webContents.send('before-close')
    state.allowClose = true
  })

  win.webContents.on('render-process-gone', () => {
    state.allowClose = true
  })

  win.webContents.on('will-navigate', (event) => event.preventDefault())

  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url)
    return { action: 'deny' }
  })

  win.loadFile(RENDERER_INDEX)
  return win
}

function windowForPath(filePath) {
  const key = pathKey(filePath)
  return BrowserWindow.getAllWindows().find((win) => {
    const state = windowStates.get(win)
    const current = state && (state.path || state.pendingFile)
    return Boolean(current) && pathKey(current) === key
  })
}

function focusWindow(win) {
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function sendMenu(command) {
  return (item, win) => {
    if (win) win.webContents.send('menu', command)
  }
}

function buildMenu() {
  const viewItems = [
    { label: 'Editor', accelerator: 'CmdOrCtrl+1', click: sendMenu('view:editor') },
    { label: 'Split', accelerator: 'CmdOrCtrl+2', click: sendMenu('view:split') },
    { label: 'Preview', accelerator: 'CmdOrCtrl+3', click: sendMenu('view:preview') },
    { label: 'Sync Scroll', accelerator: 'CmdOrCtrl+Shift+Y', click: sendMenu('toggleSync') },
    { type: 'separator' },
    { role: 'zoomIn', accelerator: 'CmdOrCtrl+=' },
    { role: 'zoomOut' },
    { role: 'resetZoom' },
  ]
  if (!app.isPackaged) viewItems.push({ type: 'separator' }, { role: 'toggleDevTools' })

  return Menu.buildFromTemplate([
    {
      label: 'File',
      submenu: [
        { label: 'New', accelerator: 'CmdOrCtrl+N', click: sendMenu('new') },
        { label: 'New Window', accelerator: 'CmdOrCtrl+Shift+N', click: () => createWindow() },
        { label: 'Open...', accelerator: 'CmdOrCtrl+O', click: sendMenu('open') },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: sendMenu('save') },
        { label: 'Save As...', accelerator: 'CmdOrCtrl+Shift+S', click: sendMenu('saveAs') },
        { type: 'separator' },
        { role: 'quit', label: 'Exit' },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { label: 'Undo', accelerator: 'CmdOrCtrl+Z', registerAccelerator: false, click: sendMenu('undo') },
        { label: 'Redo', accelerator: 'CmdOrCtrl+Y', registerAccelerator: false, click: sendMenu('redo') },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { type: 'separator' },
        { role: 'selectAll' },
      ],
    },
    { label: 'View', submenu: viewItems },
  ])
}

function registerIpc() {
  ipcMain.handle('open', async (event) => {
    const { win, state } = stateFor(event)
    const result = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: FILE_FILTERS })
    if (result.canceled || result.filePaths.length === 0) return null
    return readForWindow(state, result.filePaths[0])
  })

  ipcMain.handle('read', (event, filePath) => readForWindow(stateFor(event).state, filePath))

  ipcMain.handle('save', async (event, filePath, text) => {
    const { win, state } = stateFor(event)
    const target = filePath || await askSavePath(win, 'Untitled.md')
    if (!target) return null
    await writeDocument(target, text)
    await rememberStamp(state, target)
    return target
  })

  ipcMain.handle('save-as', async (event, text, currentPath) => {
    const { win, state } = stateFor(event)
    const target = await askSavePath(win, currentPath || 'Untitled.md')
    if (!target) return null
    const currentFormat = currentPath ? formatByPath.get(pathKey(currentPath)) : null
    await writeDocument(target, text, currentFormat || DEFAULT_FORMAT)
    await rememberStamp(state, target)
    return target
  })

  ipcMain.handle('changed-on-disk', (event, filePath) => changedOnDisk(stateFor(event).state, filePath))

  ipcMain.handle('confirm-overwrite', async (event, name, leaving) => {
    const { response } = await dialog.showMessageBox(stateFor(event).win, {
      type: 'warning',
      title: APP_NAME,
      message: `${name} was changed by another program.`,
      detail: leaving
        ? 'Overwrite it with your version, or discard your edits and keep the other version?'
        : 'Overwrite it with your version, or reload it and discard your edits?',
      buttons: ['Overwrite', leaving ? 'Discard My Edits' : 'Reload', 'Cancel'],
      defaultId: 2,
      cancelId: 2,
      noLink: true,
    })
    return ['save', leaving ? 'discard' : 'reload', 'cancel'][response]
  })

  ipcMain.handle('confirm-unsaved', async (event, name) => {
    const { response } = await dialog.showMessageBox(stateFor(event).win, {
      type: 'warning',
      title: APP_NAME,
      message: `Save changes to ${name}?`,
      buttons: ['Save', "Don't Save", 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    })
    return ['save', 'discard', 'cancel'][response]
  })

  ipcMain.handle('save-failed', async (event, name, message) => {
    const { response } = await dialog.showMessageBox(stateFor(event).win, {
      type: 'error',
      title: APP_NAME,
      message: `Couldn't save ${name}.`,
      detail: `${message}\n\nClose anyway and lose your changes?`,
      buttons: ['Close Anyway', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    })
    return response === 0 ? 'close' : 'cancel'
  })

  ipcMain.handle('show-error', async (event, title, message) => {
    await dialog.showMessageBox(stateFor(event).win, {
      type: 'error',
      title: APP_NAME,
      message: String(title),
      detail: String(message),
      noLink: true,
    })
  })

  ipcMain.handle('get-settings', () => settings)

  ipcMain.on('set-settings', (event, partial) => updateSettings(partial))

  ipcMain.on('set-doc-state', (event, docState) => {
    const { win, state } = stateFor(event)
    if (!state) return
    state.path = docState.path || null
    state.dirty = Boolean(docState.dirty)
    win.setTitle(windowTitle(state))
  })

  ipcMain.on('close-window', (event) => {
    const { win, state } = stateFor(event)
    if (!state) return
    state.allowClose = true
    win.close()
  })

  ipcMain.on('ready', async (event) => {
    const { win, state } = stateFor(event)
    if (!state || !state.pendingFile) return
    const filePath = state.pendingFile
    state.pendingFile = null
    try {
      win.webContents.send('open-file', await readForWindow(state, filePath))
    } catch (error) {
      dialog.showMessageBox(win, { type: 'error', title: APP_NAME, message: `Couldn't open ${path.basename(filePath)}.`, detail: error.message })
    }
  })

  ipcMain.on('open-external', (event, url) => openExternal(url))
}

function start() {
  nativeTheme.themeSource = 'system'
  nativeTheme.on('updated', () => {
    for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(backgroundColor())
  })
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => callback(false))
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => callback({ cancel: isRemoteFileUrl(details.url) }))
  loadSettings()
  registerIpc()
  Menu.setApplicationMenu(buildMenu())
  createWindow(fileFromArgv(process.argv, process.cwd()))
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (event, argv, cwd) => {
    const filePath = fileFromArgv(argv, cwd)
    const existing = filePath ? windowForPath(filePath) : BrowserWindow.getAllWindows()[0]
    if (existing) focusWindow(existing)
    else createWindow(filePath)
  })
  app.on('window-all-closed', () => app.quit())
  app.whenReady().then(start)
}
