import 'katex/dist/katex.min.css'
import './style.css'
import DOMPurify from 'dompurify'
import { renderMarkdown, FORMATS } from './render.js'
import { renderDiagrams } from './enhance.js'
import { createEditor } from './editor.js'

const ez = window.ez
const darkQuery = matchMedia('(prefers-color-scheme: dark)')
const MARKDOWN_FILE = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdx|rmd|qmd|txt)$/i
const VIEWS = ['editor', 'split', 'preview']
const CLOBBERING_TAGS = new Set(['IMG', 'FORM', 'EMBED', 'OBJECT', 'IFRAME'])

const purifyConfig = {
  USE_PROFILES: { html: true, svg: true, svgFilters: true, mathMl: true },
  ADD_ATTR: ['data-line', 'data-wikilink', 'target'],
  FORBID_TAGS: ['style'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|file):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
}

const els = {
  file: document.getElementById('ez-file'),
  dirty: document.getElementById('ez-dirty'),
  main: document.getElementById('ez-main'),
  editor: document.getElementById('ez-editor'),
  divider: document.getElementById('ez-divider'),
  preview: document.getElementById('ez-preview'),
  content: document.getElementById('ez-content'),
  format: document.getElementById('ez-format'),
  words: document.getElementById('ez-words'),
  buttons: document.querySelectorAll('#ez-actions button'),
}

const doc = { path: null, savedText: '', format: 'auto' }
const settings = { view: 'split', sync: true, split: 0.5 }
const editor = createEditor(els.editor, onEditorChange)

let lastDocState = ''
let resolvedFormat = ''
let frame = 0
let renderToken = 0
let diagramTimer = 0
let shownDiagrams = ''
let points = null
let scrollLock = ''
let scrollLockTimer = 0
let closing = false
let previewStale = false

const commands = {
  new: newDocument,
  open: openDocument,
  save: () => saveCurrent(false),
  saveAs: () => save(true),
  'view:editor': () => setView('editor'),
  'view:split': () => setView('split'),
  'view:preview': () => setView('preview'),
  toggleSync,
  undo: () => editor.undo(),
  redo: () => editor.redo(),
}

function baseName(path) {
  return path ? path.split(/[\\/]/).pop() : ''
}

function errorText(error) {
  return error && error.message ? error.message : String(error)
}

function showError(title, error) {
  return ez.showError(title, errorText(error))
}

function isDirty() {
  return editor.getText() !== doc.savedText
}

function keepSafeIds(node, data) {
  if (data.attrName === 'id' && !CLOBBERING_TAGS.has(node.nodeName)) data.forceKeepAttr = true
}

function updateDocState() {
  const dirty = isDirty()
  const key = doc.path + '\n' + dirty
  if (key === lastDocState) return
  lastDocState = key
  els.file.textContent = doc.path ? baseName(doc.path) : 'Untitled'
  els.file.title = doc.path || ''
  els.dirty.hidden = !dirty
  ez.setDocState({ path: doc.path, dirty })
}

function onEditorChange() {
  updateDocState()
  scheduleRender()
}

function countWords(text) {
  const count = (text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'\u2019_-]*/gu) || []).length
  return count === 1 ? '1 word' : count.toLocaleString() + ' words'
}

function renderOptions() {
  return {
    format: doc.format,
    fileName: baseName(doc.path),
    baseUrl: doc.path ? ez.fileUrl(ez.dirname(doc.path)) + '/' : '',
  }
}

function scheduleRender() {
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    if (settings.view === 'editor') skipPreview()
    else renderPreview(false)
  })
}

function skipPreview() {
  previewStale = true
  els.words.textContent = countWords(editor.getText())
}

function renderPreview(immediate) {
  previewStale = false
  const text = editor.getText()
  const result = renderMarkdown(text, renderOptions())
  if (doc.format === 'auto') showFormat(result.format)
  els.words.textContent = countWords(text)
  const next = document.createElement('article')
  next.id = 'ez-content'
  next.innerHTML = DOMPurify.sanitize(result.html, purifyConfig)
  showContent(next, immediate)
}

function showContent(next, immediate) {
  const token = ++renderToken
  clearTimeout(diagramTimer)
  const sources = [...next.querySelectorAll('pre.mermaid')].map((pre) => pre.textContent)
  if (sources.length === 0) {
    swapContent(next)
    return
  }
  const dark = darkQuery.matches
  const key = JSON.stringify([dark, sources])
  const run = async () => {
    next.hidden = true
    els.preview.append(next)
    await renderDiagrams(next, { dark }).catch(() => null)
    if (token !== renderToken) {
      next.remove()
      return
    }
    shownDiagrams = key
    next.hidden = false
    swapContent(next)
  }
  if (immediate || key === shownDiagrams) run()
  else diagramTimer = setTimeout(run, 250)
}

function swapContent(next) {
  els.content.replaceWith(next)
  els.content = next
  points = null
  syncFromEditor()
}

function showFormat(format) {
  if (format === resolvedFormat) return
  resolvedFormat = format
  const known = FORMATS.find((item) => item.id === format)
  els.format.options[0].textContent = 'Auto (' + (known ? known.label : format) + ')'
}

function fillFormats() {
  for (const item of FORMATS) els.format.add(new Option(item.label, item.id))
  els.format.value = 'auto'
}

function loadDocument(file) {
  doc.path = file.path
  doc.format = 'auto'
  els.format.value = 'auto'
  editor.setText(file.text)
  doc.savedText = editor.getText()
  updateDocState()
  renderPreview(true)
  editor.scroller.scrollTop = 0
  els.preview.scrollTop = 0
  focusView()
}

function markSaved(path, text) {
  if (!path) return false
  const moved = path !== doc.path
  doc.path = path
  doc.savedText = text
  updateDocState()
  if (moved) renderPreview(true)
  return true
}

async function writeDocument(asNew) {
  const text = editor.getText()
  const path = asNew ? await ez.saveAs(text, doc.path) : await ez.save(doc.path, text)
  return markSaved(path, text)
}

async function save(asNew) {
  try {
    return await writeDocument(asNew)
  } catch (error) {
    showError('Could not save the file.', error)
    return false
  }
}

async function checkDisk(leaving) {
  if (!doc.path || !(await ez.changedOnDisk(doc.path))) return 'save'
  return ez.confirmOverwrite(baseName(doc.path), leaving)
}

async function saveCurrent(leaving) {
  const choice = await checkDisk(leaving)
  if (choice === 'save') return save(false)
  if (choice === 'reload') await reloadDocument()
  return choice === 'discard'
}

function replaceText(text) {
  const top = editor.scroller.scrollTop
  editor.setText(text)
  doc.savedText = editor.getText()
  updateDocState()
  renderPreview(true)
  editor.scroller.scrollTop = top
}

async function reloadDocument() {
  try {
    replaceText((await ez.read(doc.path)).text)
  } catch (error) {
    showError('Could not reload the file.', error)
  }
}

async function reloadIfChanged() {
  const path = doc.path
  if (!path || closing || isDirty() || !(await ez.changedOnDisk(path))) return
  try {
    const file = await ez.read(path)
    if (path === doc.path && !isDirty()) replaceText(file.text)
  } catch {}
}

async function ensureSaved() {
  if (!isDirty()) return true
  if (doc.path) return saveCurrent(true)
  const choice = await ez.confirmUnsaved('Untitled')
  if (choice === 'save') return save(false)
  return choice === 'discard'
}

async function newDocument() {
  if (await ensureSaved()) loadDocument({ path: null, text: '' })
}

async function openDocument() {
  if (!(await ensureSaved())) return
  try {
    const file = await ez.open()
    if (file) loadDocument(file)
  } catch (error) {
    showError('Could not open the file.', error)
  }
}

async function openPath(path) {
  if (!(await ensureSaved())) return
  try {
    loadDocument(await ez.read(path))
  } catch {}
}

async function closeWithPath() {
  const choice = await checkDisk(true)
  if (choice === 'cancel') return
  if (choice === 'discard') {
    ez.closeWindow()
    return
  }
  try {
    await writeDocument(false)
    ez.closeWindow()
  } catch (error) {
    const choice = await ez.saveFailed(baseName(doc.path), errorText(error))
    if (choice === 'close') ez.closeWindow()
  }
}

async function handleBeforeClose() {
  if (closing) return
  closing = true
  try {
    if (!isDirty()) ez.closeWindow()
    else if (doc.path) await closeWithPath()
    else if (await ensureSaved()) ez.closeWindow()
  } finally {
    closing = false
  }
}

function applyView(view) {
  settings.view = view
  document.body.dataset.view = view
  for (const button of els.buttons) {
    if (!button.dataset.command.startsWith('view:')) continue
    const active = button.dataset.command === 'view:' + view
    button.classList.toggle('active', active)
    button.setAttribute('aria-pressed', String(active))
  }
  points = null
  if (view !== 'editor' && previewStale) renderPreview(true)
  if (view !== 'preview') editor.view.requestMeasure()
  if (view === 'split') requestAnimationFrame(syncFromEditor)
}

function setView(view) {
  applyView(view)
  ez.setSettings({ view })
  focusView()
}

function focusView() {
  if (settings.view === 'preview') els.preview.focus()
  else editor.focus()
}

function applySplit(ratio) {
  settings.split = Math.min(0.85, Math.max(0.15, ratio))
  els.editor.style.flexBasis = settings.split * 100 + '%'
  points = null
}

function toggleSync() {
  settings.sync = !settings.sync
  ez.setSettings({ sync: settings.sync })
  syncFromEditor()
}

function canSync() {
  return settings.sync && settings.view === 'split'
}

function syncFromEditor() {
  if (canSync() && lockScroll('editor')) syncPreviewToEditor()
}

function syncFromPreview() {
  if (canSync() && lockScroll('preview')) syncEditorToPreview()
}

function lockScroll(source) {
  if (scrollLock && scrollLock !== source) return false
  scrollLock = source
  clearTimeout(scrollLockTimer)
  scrollLockTimer = setTimeout(() => {
    scrollLock = ''
  }, 120)
  return true
}

function previewPoints() {
  if (points) return points
  const base = els.preview.getBoundingClientRect().top - els.preview.scrollTop
  points = [{ line: 0, top: 0 }]
  for (const el of els.content.querySelectorAll('[data-line]')) {
    const line = Number(el.dataset.line)
    const top = el.getBoundingClientRect().top - base
    const last = points[points.length - 1]
    if (line > last.line && top > last.top) points.push({ line, top })
  }
  const last = points[points.length - 1]
  const end = { line: editor.lineCount(), top: els.preview.scrollHeight }
  if (end.line > last.line && end.top > last.top) points.push(end)
  return points
}

function interpolate(value, from, to) {
  const list = previewPoints()
  if (list.length === 1) return 0
  let i = 0
  while (i < list.length - 2 && list[i + 1][from] <= value) i++
  const a = list[i]
  const b = list[i + 1]
  const t = Math.min(1, Math.max(0, (value - a[from]) / (b[from] - a[from])))
  return a[to] + t * (b[to] - a[to])
}

function atBottom(el) {
  return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2
}

function syncPreviewToEditor() {
  if (atBottom(editor.scroller)) els.preview.scrollTop = els.preview.scrollHeight
  else els.preview.scrollTop = interpolate(editor.topLine(), 'line', 'top')
}

function syncEditorToPreview() {
  if (atBottom(els.preview)) editor.scroller.scrollTop = editor.scroller.scrollHeight
  else editor.scrollToLine(interpolate(els.preview.scrollTop, 'top', 'line'))
}

function scrollToAnchor(id) {
  const target = [...els.content.querySelectorAll('[id]')].find((el) => el.id === id)
  if (target) target.scrollIntoView({ block: 'start' })
}

function followLink(href) {
  if (href.startsWith('#')) {
    scrollToAnchor(safeDecode(href.slice(1)))
    return
  }
  if (/^(https?|mailto):/i.test(href)) {
    ez.openExternal(href)
    return
  }
  if (!doc.path || /^[a-z][a-z0-9+.-]*:/i.test(href)) return
  const [target, hash = ''] = href.split('#')
  const file = safeDecode(target.split('?')[0])
  if (!file || !MARKDOWN_FILE.test(file)) return
  const path = ez.joinPath(ez.dirname(doc.path), file)
  if (path.toLowerCase() === doc.path.toLowerCase()) scrollToAnchor(safeDecode(hash))
  else openPath(path)
}

function safeDecode(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function hasFiles(event) {
  return Boolean(event.dataTransfer && event.dataTransfer.types.includes('Files'))
}

function canOpenDropped(path) {
  const name = baseName(path)
  return MARKDOWN_FILE.test(name) || !name.includes('.')
}

function onDrop(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  event.stopPropagation()
  const file = event.dataTransfer.files[0]
  const path = file ? ez.pathForFile(file) : ''
  if (path && canOpenDropped(path)) openPath(path)
}

function onDragOver(event) {
  if (!hasFiles(event)) return
  event.preventDefault()
  event.stopPropagation()
}

function startResize(event) {
  els.divider.setPointerCapture(event.pointerId)
  document.body.classList.add('resizing')
}

function moveResize(event) {
  if (!els.divider.hasPointerCapture(event.pointerId)) return
  const rect = els.main.getBoundingClientRect()
  applySplit((event.clientX - rect.left) / rect.width)
}

function endResize() {
  document.body.classList.remove('resizing')
  ez.setSettings({ split: settings.split })
}

function resetSplit() {
  applySplit(0.5)
  ez.setSettings({ split: settings.split })
}

function bindEvents() {
  for (const button of els.buttons) {
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', () => commands[button.dataset.command]())
  }
  els.format.addEventListener('change', () => {
    doc.format = els.format.value
    renderPreview(true)
  })
  els.preview.addEventListener('click', (event) => {
    const link = event.target.closest('a[href]')
    if (!link) return
    event.preventDefault()
    followLink(link.getAttribute('href'))
  })
  els.preview.addEventListener('load', () => { points = null }, true)
  els.preview.addEventListener('toggle', () => { points = null }, true)
  els.preview.addEventListener('scroll', syncFromPreview)
  editor.scroller.addEventListener('scroll', syncFromEditor)
  els.divider.addEventListener('pointerdown', startResize)
  els.divider.addEventListener('pointermove', moveResize)
  els.divider.addEventListener('lostpointercapture', endResize)
  els.divider.addEventListener('dblclick', resetSplit)
  window.addEventListener('resize', () => { points = null })
  window.addEventListener('focus', reloadIfChanged)
  window.addEventListener('dragover', onDragOver, true)
  window.addEventListener('drop', onDrop, true)
  darkQuery.addEventListener('change', () => renderPreview(true))
}

function applySettings(saved) {
  if (VIEWS.includes(saved.view)) settings.view = saved.view
  if (typeof saved.sync === 'boolean') settings.sync = saved.sync
  if (typeof saved.split === 'number') settings.split = saved.split
  applySplit(settings.split)
  applyView(settings.view)
}

async function start() {
  DOMPurify.addHook('uponSanitizeAttribute', keepSafeIds)
  fillFormats()
  bindEvents()
  ez.onMenu((command) => {
    if (commands[command]) commands[command]()
  })
  ez.onOpenFile(async (file) => {
    if (await ensureSaved()) loadDocument(file)
  })
  ez.onBeforeClose(handleBeforeClose)
  applySettings((await ez.getSettings()) || {})
  updateDocState()
  renderPreview(true)
  ez.ready()
  focusView()
}

start()
