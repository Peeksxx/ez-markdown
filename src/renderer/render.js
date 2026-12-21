import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex/dist/katex.js'
import AsciiMathParser from 'asciimath2tex'
import hljs from 'highlight.js/lib/common'
import latex from 'highlight.js/lib/languages/latex'
import powershell from 'highlight.js/lib/languages/powershell'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import julia from 'highlight.js/lib/languages/julia'
import anchor from 'markdown-it-anchor'
import footnote from 'markdown-it-footnote'
import deflist from 'markdown-it-deflist'
import abbr from 'markdown-it-abbr'
import mark from 'markdown-it-mark'
import sub from 'markdown-it-sub'
import sup from 'markdown-it-sup'
import ins from 'markdown-it-ins'
import taskLists from 'markdown-it-task-lists'
import { full as emoji } from 'markdown-it-emoji'
import { detectFormat, readMetadataBlock, looksLikeFrontMatter, closesFence } from './detect.js'

export const FORMATS = [
  { id: 'auto', label: 'Auto' },
  { id: 'gfm', label: 'GitHub' },
  { id: 'commonmark', label: 'CommonMark' },
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'pandoc', label: 'Pandoc' },
  { id: 'rmarkdown', label: 'R Markdown' },
  { id: 'quarto', label: 'Quarto' },
  { id: 'mdx', label: 'MDX' },
  { id: 'multimarkdown', label: 'MultiMarkdown' },
]

const PANDOC_FORMATS = new Set(['pandoc', 'rmarkdown', 'quarto'])
const SUBSCRIPT_FORMATS = new Set(['pandoc', 'rmarkdown', 'quarto', 'multimarkdown'])
const ASCIIMATH_LANGUAGES = new Set(['asciimath', 'asciimath2', 'am'])
const KEPT_ATTRIBUTES = new Set(['width', 'height', 'style', 'title', 'lang'])
const IMAGE_FILE = /\.(png|jpe?g|gif|svg|webp|bmp|avif|ico)$/i
const KNOWN_FILE = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdx|rmd|qmd|txt|canvas|pdf|png|jpe?g|gif|svg|webp|bmp|avif|ico|mp3|mp4|webm|wav|ogg|m4a|mov)$/i
const HAS_SCHEME = /^([a-z][a-z0-9+.-]*:|\/|#)/i
const DRIVE_PATH = /^[a-z]:(\\|\/|%5c)/i
const HTML_MEDIA_TAG = /<(?:img|source|video)\b[^>]*>/gi
const MEDIA_ATTRIBUTE = /(\s(src|srcset|poster)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi
const SRCSET_URL = /(^|,)(\s*)([^\s,]\S*?)(?=,?(\s|$))/g
const ATTRIBUTE_TOKEN = /\s*(?:([.#])([\w:-]+)|([\w-]+)=("[^"]*"|'[^']*'|[^\s"'}]+)|-(?=\s|$))\s*/y

const KATEX_OPTIONS = {
  throwOnError: true,
  output: 'htmlAndMathml',
  trust: false,
  strict: 'ignore',
}

const CALLOUT_ALIASES = {
  hint: 'tip',
  check: 'success',
  done: 'success',
  help: 'question',
  faq: 'question',
  attention: 'warning',
  error: 'danger',
  bug: 'danger',
  fail: 'failure',
  missing: 'failure',
  summary: 'abstract',
  tldr: 'abstract',
  cite: 'quote',
}

texmath.rules.ezBacktick = { inline: texmath.rules.gitlab.inline, block: [] }
texmath.rules.ezDollars = {
  inline: texmath.rules.dollars.inline,
  block: [
    {
      name: 'math_block_eqno',
      rex: /\$\$((?:[^$\n]|\n(?![ \t]*\n))*?[^\\$])\$\$[ \t]*\(([^)\s]+?)\)[ \t]*$/gmy,
      tmpl: '$1',
      tag: '$$',
    },
    {
      name: 'math_block',
      rex: /\$\$((?:[^$\n]|\n(?![ \t]*\n))*?[^\\$])\$\$[ \t]*$/gmy,
      tmpl: '$1',
      tag: '$$',
    },
  ],
}
texmath.rules.ezBrackets = {
  inline: texmath.rules.brackets.inline,
  block: [
    {
      name: 'math_block_eqno',
      rex: /\\\[((?:[^\n]|\n(?![ \t]*\n))+?)\\\][ \t]*\(([^)\s]+?)\)[ \t]*$/gmy,
      tmpl: '$1',
      tag: '\\[',
    },
    {
      name: 'math_block',
      rex: /\\\[((?:[^\n]|\n(?![ \t]*\n))+?)\\\][ \t]*$/gmy,
      tmpl: '$1',
      tag: '\\[',
    },
  ],
}
texmath.rules.ezEnvironment = {
  inline: [],
  block: [{
    name: 'math_block',
    rex: /(\\begin\{([A-Za-z]+\*?)\}(?:[^\n]|\n(?![ \t]*\n))+?\\end\{\2\})[ \t]*$/gmy,
    tmpl: '$1',
    tag: '\\begin{',
  }],
}

hljs.registerLanguage('latex', latex)
hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerLanguage('julia', julia)

const CACHE_LIMIT = 5000
const parsers = new Map()
const mathCache = new Map()
const highlightCache = new Map()
let asciiMath = null

export function renderMarkdown(text, { format = 'auto', fileName = '', baseUrl = '' } = {}) {
  const source = String(text ?? '').replace(/^\uFEFF/, '')
  const resolved = isKnownFormat(format) ? format : detectFormat(source, fileName)
  const html = parserFor(resolved).render(source, { baseUrl })
  return { html, format: resolved }
}

function isKnownFormat(id) {
  return id !== 'auto' && FORMATS.some((item) => item.id === id)
}

function parserFor(format) {
  if (!parsers.has(format)) parsers.set(format, createParser(format))
  return parsers.get(format)
}

function createParser(format) {
  const md = format === 'commonmark'
    ? new MarkdownIt('commonmark', { html: true })
    : new MarkdownIt({ html: true, linkify: true, typographer: false })

  md.use(mathSupport).use(codeBlocks).use(images).use(sourceLines)
  if (format === 'commonmark') return md

  md.use(frontMatter)
    .use(wwwLinks)
    .use(callouts)
    .use(wikilinks)
    .use(chunkHeaders)
    .use(taskLists)
    .use(footnote)
    .use(deflist)
    .use(abbr)
    .use(mark)
    .use(SUBSCRIPT_FORMATS.has(format) ? sub : singleTildeStrike)
    .use(sup)
    .use(ins)
    .use(emoji, { shortcuts: {} })
    .use(anchor, { slugify, tabIndex: false, failOnNonUnique: false })

  if (format === 'obsidian') md.use(obsidianComments)
  if (format === 'mdx') md.use(mdxModules)
  if (format === 'multimarkdown') md.use(multiMarkdownMetadata)
  if (PANDOC_FORMATS.has(format)) {
    md.use(fencedDivs).use(citations).use(bracketedSpans).use(pandocAttributes)
  }
  return md
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function lineText(state, line) {
  return state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
}

function slugify(text) {
  return String(text).trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function encodePath(path) {
  return path.split('/').map(encodeURIComponent).join('/')
}

function driveFileUrl(src) {
  try {
    return new URL(`file:///${src.replace(/%5c|\\/gi, '/')}`).href
  } catch {
    return src
  }
}

function resolveUrl(src, baseUrl) {
  if (src && DRIVE_PATH.test(src)) return driveFileUrl(src)
  if (!src || !baseUrl || HAS_SCHEME.test(src)) return src
  try {
    return new URL(src, baseUrl).href
  } catch {
    return src
  }
}

function cached(cache, key, compute) {
  if (!cache.has(key)) {
    if (cache.size >= CACHE_LIMIT) cache.clear()
    cache.set(key, compute())
  }
  return cache.get(key)
}

function renderTex(tex, displayMode) {
  return cached(mathCache, `${displayMode ? 'D' : 'I'}${tex}`, () => renderTexUncached(tex, displayMode))
}

function renderTexUncached(tex, displayMode) {
  try {
    return katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode })
  } catch (error) {
    const tag = displayMode ? 'div' : 'span'
    return `<${tag} class="math-error" title="${escapeHtml(error.message)}">${escapeHtml(tex)}</${tag}>`
  }
}

function asciiMathToTex(text) {
  if (!asciiMath) asciiMath = new AsciiMathParser()
  return asciiMath.parse(text.trim())
}

function mathSupport(md) {
  md.use(texmath, {
    engine: katex,
    delimiters: ['ezBacktick', 'ezDollars', 'ezBrackets', 'ezEnvironment'],
  })
  md.renderer.rules.math_inline = (tokens, idx) => renderTex(tokens[idx].content, false)
  md.renderer.rules.math_inline_double = (tokens, idx) => renderTex(tokens[idx].content, true)
  md.renderer.rules.math_block = (tokens, idx, options, env, self) =>
    mathBlock(tokens[idx].content, self.renderAttrs(tokens[idx]))
  md.renderer.rules.math_block_eqno = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    return mathBlock(`${token.content}\\tag{${token.info}}`, self.renderAttrs(token))
  }
}

function mathBlock(tex, attributes) {
  return `<div class="math-block"${attributes}>${renderTex(tex, true)}</div>\n`
}

function fenceLanguage(info) {
  return (info || '').trim().split(/\s+/)[0].toLowerCase()
}

function highlight(code, language) {
  if (!language || !hljs.getLanguage(language)) return escapeHtml(code)
  return cached(highlightCache, `${language}\n${code}`, () => hljs.highlight(code, { language, ignoreIllegals: true }).value)
}

function codeBlocks(md) {
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    const language = fenceLanguage(token.info)
    const attributes = self.renderAttrs(token)

    if (language === 'mermaid') {
      return `<pre class="mermaid"${attributes}>${escapeHtml(token.content)}</pre>\n`
    }
    if (language === 'math') return mathBlock(token.content, attributes)
    if (ASCIIMATH_LANGUAGES.has(language)) return mathBlock(asciiMathToTex(token.content), attributes)

    const className = language ? `hljs language-${escapeHtml(language)}` : 'hljs'
    return `<pre${attributes}><code class="${className}">${highlight(token.content, language)}</code></pre>\n`
  }
}

function images(md) {
  const renderImage = md.renderer.rules.image
  md.renderer.rules.image = (tokens, idx, options, env, self) => {
    const token = tokens[idx]
    token.attrSet('src', resolveUrl(token.attrGet('src'), env.baseUrl))
    return renderImage(tokens, idx, options, env, self)
  }

  md.renderer.rules.html_block = (tokens, idx, options, env) => resolveHtmlMedia(tokens[idx].content, env.baseUrl)
  md.renderer.rules.html_inline = (tokens, idx, options, env) => resolveHtmlMedia(tokens[idx].content, env.baseUrl)
}

function resolveHtmlMedia(html, baseUrl) {
  return html.replace(HTML_MEDIA_TAG, (tag) => tag.replace(MEDIA_ATTRIBUTE, (all, start, name, double, single, bare) => {
    const quote = double !== undefined ? '"' : single !== undefined ? "'" : ''
    const value = double ?? single ?? bare
    const resolved = name.toLowerCase() === 'srcset' ? resolveSrcset(value, baseUrl) : resolveUrl(value, baseUrl)
    return start + quote + resolved + quote
  }))
}

function resolveSrcset(value, baseUrl) {
  return value.replace(SRCSET_URL, (all, comma, space, url) => comma + space + resolveUrl(url, baseUrl))
}

function sourceLines(md) {
  md.core.ruler.push('source_lines', (state) => {
    let footnoteDepth = 0
    for (const token of state.tokens) {
      if (token.type === 'footnote_block_open') footnoteDepth++
      if (token.type === 'footnote_block_close') footnoteDepth--
      if (footnoteDepth || !token.map || token.nesting === -1 || token.type === 'inline') continue
      token.attrSet('data-line', String(token.map[0]))
    }
  })
}

function wwwLinks(md) {
  md.linkify.set({ fuzzyLink: true })
  const match = md.linkify.match.bind(md.linkify)
  md.linkify.match = (text) => (match(text) || []).filter((link) => link.schema || /^www\./i.test(link.raw))
}

function singleTildeStrike(md) {
  md.inline.ruler.before('strikethrough', 'single_tilde', (state, silent) => {
    const start = state.pos
    if (state.src.charCodeAt(start) !== 0x7E || state.src.charCodeAt(start - 1) === 0x7E) return false
    const match = /^~([^\s~](?:[^~\n]*[^\s~])?)~(?!~)/.exec(state.src.slice(start, state.posMax))
    if (!match) return false

    if (!silent) {
      state.push('s_open', 's', 1)
      const oldMax = state.posMax
      state.pos = start + 1
      state.posMax = start + 1 + match[1].length
      state.md.inline.tokenize(state)
      state.posMax = oldMax
      state.push('s_close', 's', -1)
    }
    state.pos = start + match[0].length
    return true
  })
}

function frontMatter(md) {
  md.block.ruler.before('table', 'front_matter', (state, startLine, endLine, silent) => {
    if (startLine !== 0 || state.parentType !== 'root' || state.tShift[0] !== 0) return false
    const marker = lineText(state, 0).trimEnd()
    if (marker !== '---' && marker !== '+++') return false

    const closers = marker === '---' ? ['---', '...'] : ['+++']
    let closeLine = 1
    while (closeLine < endLine && !closers.includes(lineText(state, closeLine).trimEnd())) closeLine++
    if (closeLine >= endLine) return false

    const content = state.getLines(1, closeLine, 0, false).replace(/\n$/, '')
    const kind = marker === '---' ? 'yaml' : 'toml'
    if (!looksLikeFrontMatter(content, kind)) return false
    if (silent) return true

    const token = state.push('front_matter', '', 0)
    token.block = true
    token.map = [0, closeLine + 1]
    token.content = content
    token.meta = simpleEntries(content, kind)
    state.line = closeLine + 1
    return true
  })

  md.renderer.rules.front_matter = renderFrontMatter
}

function simpleEntries(content, kind) {
  const pattern = kind === 'toml'
    ? /^([A-Za-z_][\w.-]*)\s*=\s*(.+)$/
    : /^([A-Za-z_][\w .-]*?)\s*:\s+(.+)$/
  const entries = []
  for (const line of content.split('\n')) {
    if (line.trim() === '' || line.trimStart().startsWith('#')) continue
    const match = pattern.exec(line)
    if (!match) return null
    entries.push([match[1], unquote(match[2].trim())])
  }
  return entries
}

function unquote(value) {
  const match = /^(["'])(.*)\1$/.exec(value)
  return match ? match[2] : value
}

function renderFrontMatter(tokens, idx, options, env, self) {
  const token = tokens[idx]
  const attributes = self.renderAttrs(token)
  if (!token.meta) {
    return `<pre class="front-matter"${attributes}>${escapeHtml(token.content)}</pre>\n`
  }
  if (!token.meta.length) return ''
  const rows = token.meta
    .map(([key, value]) => `<tr><th>${escapeHtml(key)}</th><td>${escapeHtml(value)}</td></tr>`)
    .join('\n')
  return `<table class="front-matter"${attributes}>\n<tbody>\n${rows}\n</tbody>\n</table>\n`
}

function multiMarkdownMetadata(md) {
  md.block.ruler.before('table', 'multimarkdown_metadata', (state, startLine, endLine, silent) => {
    if (startLine !== 0 || state.parentType !== 'root' || state.tShift[0] !== 0) return false
    const lines = []
    for (let line = 0; line < endLine; line++) lines.push(state.src.slice(state.bMarks[line], state.eMarks[line]))
    const block = readMetadataBlock(lines)
    if (!block) return false
    if (silent) return true

    const token = state.push('front_matter', '', 0)
    token.block = true
    token.map = [0, block.lineCount]
    token.content = lines.slice(0, block.lineCount).join('\n')
    token.meta = block.entries
    state.line = block.lineCount
    return true
  })
}

function callouts(md) {
  md.core.ruler.after('block', 'callouts', (state) => {
    for (let index = state.tokens.length - 1; index >= 0; index--) {
      if (state.tokens[index].type === 'blockquote_open') convertCallout(state, index)
    }
  })
}

function convertCallout(state, openIndex) {
  const tokens = state.tokens
  const open = tokens[openIndex]
  const inline = tokens[openIndex + 2]
  if (tokens[openIndex + 1].type !== 'paragraph_open' || !inline || inline.type !== 'inline') return

  const [firstLine, ...rest] = inline.content.split('\n')
  const match = /^\[!([A-Za-z][\w-]*)\]([+-]?)[ \t]*(.*)$/.exec(firstLine)
  if (!match) return

  const type = match[1].toLowerCase()
  const fold = match[2]
  const tag = fold ? 'details' : 'div'
  let closeIndex = openIndex + 1
  while (tokens[closeIndex].type !== 'blockquote_close' || tokens[closeIndex].level !== open.level) closeIndex++
  const classes = ['callout', `callout-${type}`]
  if (CALLOUT_ALIASES[type]) classes.push(`callout-${CALLOUT_ALIASES[type]}`)

  open.type = 'callout_open'
  open.tag = tag
  open.attrSet('class', classes.join(' '))
  if (fold === '+') open.attrSet('open', '')
  tokens[closeIndex].type = 'callout_close'
  tokens[closeIndex].tag = tag

  inline.content = rest.join('\n')
  const titleTag = fold ? 'summary' : 'div'
  const head = [
    blockToken(state, 'callout_title_open', titleTag, 1, 'callout-title'),
    inlineToken(state, match[3].trim() || capitalize(type)),
    blockToken(state, 'callout_title_close', titleTag, -1),
    blockToken(state, 'callout_content_open', 'div', 1, 'callout-content'),
  ]
  const emptyParagraph = inline.content.trim() === ''
  const paragraph = tokens[openIndex + 1]
  if (!emptyParagraph && paragraph.map) paragraph.map = [paragraph.map[0] + 1, paragraph.map[1]]
  tokens.splice(closeIndex, 0, blockToken(state, 'callout_content_close', 'div', -1))
  tokens.splice(openIndex + 1, emptyParagraph ? 3 : 0, ...head)
}

function blockToken(state, type, tag, nesting, className) {
  const token = new state.Token(type, tag, nesting)
  token.block = true
  if (className) token.attrSet('class', className)
  return token
}

function inlineToken(state, content) {
  const token = new state.Token('inline', '', 0)
  token.content = content
  token.children = []
  return token
}

function wikilinks(md) {
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const match = /^(!?)\[\[([^\[\]\n|\\]+)(?:\\?\|([^\[\]\n]*))?\]\]/.exec(state.src.slice(state.pos, state.pos + 1024))
    if (!match) return false
    if (!silent) {
      const token = state.push('wikilink', '', 0)
      token.meta = { embed: match[1] === '!', target: match[2].trim(), alias: (match[3] || '').trim() }
    }
    state.pos += match[0].length
    return true
  })
  md.renderer.rules.wikilink = (tokens, idx, options, env) => renderWikilink(tokens[idx].meta, env)
}

function renderWikilink({ embed, target, alias }, env) {
  const [path, ...headingParts] = target.split('#')
  const heading = headingParts.join('#').trim()
  const file = path.trim()

  if (embed && IMAGE_FILE.test(file)) {
    const src = resolveUrl(encodePath(file), env.baseUrl)
    const size = /^(\d+)(?:x(\d+))?$/.exec(alias)
    const width = size ? ` width="${size[1]}"` : ''
    const height = size && size[2] ? ` height="${size[2]}"` : ''
    const alt = size || !alias ? file : alias
    return `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}"${width}${height}>`
  }

  const linkFile = file && !KNOWN_FILE.test(file) ? `${file}.md` : file
  const hash = heading && !heading.startsWith('^') ? `#${encodeURIComponent(slugify(heading))}` : ''
  const href = encodePath(linkFile) + hash
  const label = alias || [file, heading].filter(Boolean).join(' > ')
  return `<a class="wikilink" href="${escapeHtml(href)}" data-wikilink="${escapeHtml(file)}">${escapeHtml(label)}</a>`
}

function chunkHeaders(md) {
  md.core.ruler.after('block', 'chunk_headers', (state) => {
    for (const token of state.tokens) {
      if (token.type !== 'fence') continue
      const info = token.info.trim()
      if (info === '{=html}') {
        token.type = 'html_block'
        continue
      }
      const match = /^\{\s*\.?([A-Za-z][\w+-]*)[^}]*\}$/.exec(info)
      if (!match) continue
      token.info = match[1]
      token.content = token.content.replace(/^([ \t]*#\|.*(\n|$))+/, '')
    }
  })
}

function obsidianComments(md) {
  md.block.ruler.before('table', 'obsidian_comment', (state, startLine, endLine, silent) => {
    const start = state.bMarks[startLine] + state.tShift[startLine]
    if (!state.src.startsWith('%%', start)) return false
    const close = state.src.indexOf('%%', start + 2)
    if (close < 0) return false

    let line = startLine
    while (line < endLine && state.eMarks[line] < close + 2) line++
    if (line >= endLine || state.src.slice(close + 2, state.eMarks[line]).trim() !== '') return false
    if (!silent) state.line = line + 1
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })

  md.inline.ruler.before('emphasis', 'obsidian_comment', (state, silent) => {
    if (!state.src.startsWith('%%', state.pos)) return false
    const close = state.src.indexOf('%%', state.pos + 2)
    if (close < 0 || close > state.posMax - 2) return false
    state.pos = close + 2
    return true
  })
}

function mdxModules(md) {
  md.block.ruler.before('html_block', 'mdx_jsx', (state, startLine, endLine, silent) => {
    if (state.parentType !== 'root' || state.sCount[startLine] !== 0) return false
    if (!/^<(\/?[A-Z]|>|\/>)/.test(lineText(state, startLine))) return false
    if (silent) return true

    let line = startLine
    while (line < endLine - 1 && !state.isEmpty(line + 1)) line++
    const token = state.push('fence', 'code', 0)
    token.info = 'jsx'
    token.content = state.getLines(startLine, line + 1, 0, true)
    token.map = [startLine, line + 1]
    state.line = line + 1
    return true
  })

  md.block.ruler.before('paragraph', 'mdx_module', (state, startLine, endLine, silent) => {
    if (state.parentType !== 'root' || state.sCount[startLine] !== 0) return false
    const text = lineText(state, startLine)
    const isModule = /^(import|export)\s/.test(text)
    const isComment = /^\{\/\*/.test(text)
    if (!isModule && !isComment) return false
    if (silent) return true

    let line = startLine
    if (isComment) {
      while (line < endLine - 1 && !/\*\/\}/.test(lineText(state, line))) line++
    } else {
      while (line < endLine - 1 && !state.isEmpty(line + 1)) line++
    }
    state.line = line + 1
    return true
  })
}

function fencedDivs(md) {
  const opener = /^(:{3,})[ \t]*(\{[^}]*\}|[A-Za-z][\w-]*)[ \t]*:*[ \t]*$/
  const closer = /^:{3,}[ \t]*$/

  md.block.ruler.before('fence', 'fenced_div', (state, startLine, endLine, silent) => {
    if (state.sCount[startLine] - state.blkIndent >= 4) return false
    const match = opener.exec(lineText(state, startLine))
    if (!match) return false

    let depth = 1
    let fence = ''
    let closeLine = startLine + 1
    for (; closeLine < endLine; closeLine++) {
      const text = lineText(state, closeLine)
      const fenceOpen = /^(`{3,}|~{3,})/.exec(text)
      if (fence) {
        if (closesFence(text, fence)) fence = ''
      } else if (fenceOpen) {
        fence = fenceOpen[1]
      } else if (opener.test(text)) {
        depth++
      } else if (closer.test(text)) {
        depth--
      }
      if (depth === 0) break
    }
    if (depth !== 0) return false
    if (silent) return true

    const { id, classes, attributes } = parseDivAttributes(match[2])
    const calloutClass = classes.find((name) => /^callout-[\w-]+$/.test(name))
    if (calloutClass) classes.unshift('callout')

    const open = state.push('fenced_div_open', 'div', 1)
    open.block = true
    open.map = [startLine, closeLine + 1]
    if (id) open.attrSet('id', id)
    if (classes.length) open.attrSet('class', classes.join(' '))

    const oldParent = state.parentType
    const oldLineMax = state.lineMax
    state.parentType = 'fenced_div'
    state.lineMax = closeLine
    const contentStart = state.tokens.length
    state.md.block.tokenize(state, startLine + 1, closeLine)
    if (calloutClass) shapeQuartoCallout(state, contentStart, attributes.title || capitalize(calloutClass.slice(8)))
    state.parentType = oldParent
    state.lineMax = oldLineMax

    state.push('fenced_div_close', 'div', -1).block = true
    state.line = closeLine + 1
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote', 'list'] })
}

function parseDivAttributes(text) {
  if (!text.startsWith('{')) return { id: '', classes: [text], attributes: {} }
  return parseAttributeList(text.slice(1, -1)) || { id: '', classes: [], attributes: {} }
}

function parseAttributeList(text) {
  if (!text.trim()) return null
  const result = { id: '', classes: [], attributes: {} }
  ATTRIBUTE_TOKEN.lastIndex = 0
  while (ATTRIBUTE_TOKEN.lastIndex < text.length) {
    const match = ATTRIBUTE_TOKEN.exec(text)
    if (!match) return null
    const [, prefix, name, key, value] = match
    if (prefix === '#') result.id = name
    else if (prefix === '.') result.classes.push(name)
    else if (key && KEPT_ATTRIBUTES.has(key)) result.attributes[key] = unquote(value)
  }
  return result
}

function applyAttributes(token, { id, classes, attributes }) {
  if (id) token.attrSet('id', id)
  if (classes.length) token.attrJoin('class', classes.join(' '))
  for (const [key, value] of Object.entries(attributes)) token.attrSet(key, value)
}

function shapeQuartoCallout(state, start, fallbackTitle) {
  const tokens = state.tokens
  const first = tokens[start]
  if (first && first.type === 'heading_open') {
    const close = tokens.findIndex((token, index) => index > start && token.type === 'heading_close')
    first.tag = 'div'
    first.attrSet('class', 'callout-title')
    tokens[close].tag = 'div'
    tokens.splice(close + 1, 0, blockToken(state, 'callout_content_open', 'div', 1, 'callout-content'))
  } else {
    tokens.splice(start, 0,
      blockToken(state, 'callout_title_open', 'div', 1, 'callout-title'),
      inlineToken(state, fallbackTitle),
      blockToken(state, 'callout_title_close', 'div', -1),
      blockToken(state, 'callout_content_open', 'div', 1, 'callout-content'))
  }
  tokens.push(blockToken(state, 'callout_content_close', 'div', -1))
}

function pandocAttributes(md) {
  md.core.ruler.after('inline', 'pandoc_attributes', (state) => {
    state.tokens.forEach((token, index) => {
      if (token.type !== 'inline') return
      const previous = state.tokens[index - 1]
      if (previous && previous.type === 'heading_open') headingAttributes(previous, token.children)
      inlineAttributes(token.children)
    })
  })
}

function headingAttributes(heading, children) {
  const last = children[children.length - 1]
  const match = last && last.type === 'text' && /\s*\{([^{}\n]*)\}\s*$/.exec(last.content)
  const parsed = match && parseAttributeList(match[1])
  if (!parsed) return
  last.content = last.content.slice(0, match.index)
  applyAttributes(heading, parsed)
}

function inlineAttributes(children) {
  for (let index = 1; index < children.length; index++) {
    const token = children[index]
    const target = attributeTarget(children, index - 1)
    const match = target && token.type === 'text' && /^\{([^{}\n]*)\}/.exec(token.content)
    const parsed = match && parseAttributeList(match[1])
    if (!parsed) continue
    token.content = token.content.slice(match[0].length)
    applyAttributes(target, parsed)
  }
}

function attributeTarget(children, index) {
  const token = children[index]
  if (token.type === 'image' || token.type === 'code_inline') return token
  if (token.type !== 'link_close') return null
  for (let open = index - 1; open >= 0; open--) {
    if (children[open].type === 'link_open') return children[open]
  }
  return null
}

function bracketedSpans(md) {
  md.inline.ruler.before('link', 'bracketed_span', (state, silent) => {
    const start = state.pos
    if (state.src.charCodeAt(start) !== 0x5B) return false
    const match = /^\[([^\[\]\n]+)\]\{([^{}\n]+)\}/.exec(state.src.slice(start, start + 1024))
    const parsed = match && parseAttributeList(match[2])
    if (!parsed) return false

    if (!silent) {
      applyAttributes(state.push('bracketed_span_open', 'span', 1), parsed)
      const oldMax = state.posMax
      state.pos = start + 1
      state.posMax = start + 1 + match[1].length
      state.md.inline.tokenize(state)
      state.posMax = oldMax
      state.push('bracketed_span_close', 'span', -1)
    }
    state.pos = start + match[0].length
    return true
  })
}

function citations(md) {
  const citation = /^\[(?:[^\[\]\n]*[\s;])?-?@[A-Za-z0-9_][^\[\]\n]*\]/
  md.inline.ruler.before('link', 'citation', (state, silent) => {
    if (state.src.charCodeAt(state.pos) !== 0x5B) return false
    const match = citation.exec(state.src.slice(state.pos, state.pos + 1024))
    if (!match) return false
    const next = state.src[state.pos + match[0].length]
    if (next === '(' || next === '[' || next === ':') return false
    if (!silent) state.push('citation', '', 0).content = match[0]
    state.pos += match[0].length
    return true
  })
  md.renderer.rules.citation = (tokens, idx) => `<span class="cite">${escapeHtml(tokens[idx].content)}</span>`
}
