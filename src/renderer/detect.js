const EXTENSION_FORMATS = {
  mdx: 'mdx',
  rmd: 'rmarkdown',
  qmd: 'quarto',
}

const MULTIMARKDOWN_KEYS = new Set([
  'title', 'author', 'date', 'subtitle', 'affiliation', 'keywords', 'copyright',
  'base header level', 'css', 'html header', 'language', 'quotes language',
  'latex input', 'latex config', 'mmd header', 'mmd footer',
])

const METADATA_LINE = /^([A-Za-z0-9][\w \t-]{0,40}?):([ \t].*)?$/
const FRONT_MATTER = /^(---|\+\+\+)\n([\s\S]*?)\n(---|\.\.\.|\+\+\+)[ \t]*(\n|$)/
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/

export function detectFormat(text, fileName = '') {
  const source = String(text ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const extension = fileExtension(fileName)
  if (EXTENSION_FORMATS[extension]) return EXTENSION_FORMATS[extension]
  if (extension === 'mmd' && hasMultiMarkdownMetadata(source)) return 'multimarkdown'
  return detectFromContent(source)
}

export function looksLikeFrontMatter(content, kind) {
  if (content.trim() === '') return true
  const keyLine = kind === 'toml' ? /^([\w".-]+\s*=|\[)/m : /^[\w"'.-][^:\n]*:(\s|$)/m
  return keyLine.test(content)
}

export function closesFence(line, marker) {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
  return Boolean(match) && match[1][0] === marker[0] && match[1].length >= marker.length
}

export function readMetadataBlock(lines) {
  const entries = []
  let index = 0
  for (; index < lines.length && lines[index].trim() !== ''; index++) {
    const line = lines[index]
    const match = METADATA_LINE.exec(line)
    if (match) {
      entries.push([match[1].trim(), (match[2] || '').trim()])
    } else if (entries.length && /^[ \t]+\S/.test(line)) {
      const last = entries[entries.length - 1]
      last[1] = `${last[1]} ${line.trim()}`.trim()
    } else {
      return null
    }
  }
  return entries.length ? { entries, lineCount: index } : null
}

function fileExtension(fileName) {
  const match = /\.([^./\\]+)$/.exec(fileName || '')
  return match ? match[1].toLowerCase() : ''
}

function hasMultiMarkdownMetadata(source) {
  const lines = source.split('\n')
  const block = readMetadataBlock(lines)
  if (!block || block.lineCount >= lines.length) return false
  const firstKey = block.entries[0][0].toLowerCase()
  return block.entries.length >= 2 || MULTIMARKDOWN_KEYS.has(firstKey)
}

function readFrontMatter(source) {
  const match = FRONT_MATTER.exec(source)
  return match && looksLikeFrontMatter(match[2], match[1] === '+++' ? 'toml' : 'yaml') ? match : null
}

function detectFromContent(source) {
  const frontMatter = readFrontMatter(source)
  const body = frontMatter ? source.slice(frontMatter[0].length) : source
  const { prose, fences } = separateCode(body)

  if (isObsidian(prose)) return 'obsidian'

  const chunks = fences.filter((fence) => /^\{\s*[A-Za-z]/.test(fence.info))
  if (chunks.length) {
    const quartoFrontMatter = frontMatter && /^format\s*:/m.test(frontMatter[2])
    const chunkOptions = chunks.some((fence) => /^#\|/.test(fence.body))
    return quartoFrontMatter || chunkOptions ? 'quarto' : 'rmarkdown'
  }

  const attributeFences = fences.some((fence) => /^\{\s*[.#=]/.test(fence.info))
  if (attributeFences || isPandoc(prose)) return 'pandoc'
  if (isMdx(prose)) return 'mdx'
  if (!frontMatter && hasMultiMarkdownMetadata(source)) return 'multimarkdown'
  return 'gfm'
}

function separateCode(source) {
  const prose = []
  const fences = []
  let fence = null
  for (const line of source.split('\n')) {
    if (fence) {
      if (closesFence(line, fence.marker)) fence = null
      else fence.lines.push(line)
      continue
    }
    const open = FENCE_OPEN.exec(line)
    if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
      fence = { marker: open[1], info: open[2].trim(), lines: [] }
      fences.push(fence)
      continue
    }
    prose.push(line)
  }
  for (const item of fences) item.body = item.lines.join('\n')
  return { prose: prose.join('\n').replace(/`[^`\n]*`/g, ''), fences }
}

function isObsidian(prose) {
  return /\[\[[^\[\]\n]+\]\]/.test(prose)
    || /%%\S[^\n]*?%%|^%%[ \t]*$/m.test(prose)
    || /^[ \t]*>[ \t]*\[![\w-]+\]([+-]|[ \t]+\S)/m.test(prose)
}

function isPandoc(prose) {
  return /^:{3,}[ \t]*(\{[^}\n]*\}|[A-Za-z][\w-]*)[ \t]*$/m.test(prose)
    || /\{[ \t]*[#.][A-Za-z][^}\n]*\}/.test(prose)
    || /(?<!\()\[(?:[^\[\]\n]*[\s;])?-?@[A-Za-z0-9_][^\[\]\n]*\](?![(\[:])/.test(prose)
}

function isMdx(prose) {
  return /^(import\s+[\w{}*,\s]+\s+from\s+['"]|import\s+['"]|export\s+(default|const|let|var|function|class|async|\{))/m.test(prose)
}
