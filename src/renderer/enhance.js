import DOMPurify from 'dompurify'

const CACHE_LIMIT = 100
const THEMES = {
  light: { theme: 'neutral' },
  dark: {
    theme: 'base',
    themeVariables: {
      darkMode: true,
      background: '#1e1e1e',
      primaryColor: '#2b2b2b',
      primaryTextColor: '#e3e3e3',
      primaryBorderColor: '#707070',
      secondaryColor: '#333333',
      tertiaryColor: '#262626',
      lineColor: '#a0a0a0',
    },
  },
}

const cache = new Map()
let mermaidPromise = null
let currentTheme = ''
let latestCall = 0
let diagramCount = 0

function loadMermaid() {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then((module) => module.default)
      .catch((error) => {
        mermaidPromise = null
        throw error
      })
  }
  return mermaidPromise
}

function useTheme(mermaid, theme) {
  if (theme === currentTheme) return
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', ...THEMES[theme] })
  currentTheme = theme
}

async function renderSource(mermaid, source) {
  diagramCount += 1
  try {
    const { svg } = await mermaid.render(`ez-mermaid-${diagramCount}`, source)
    return { svg: DOMPurify.sanitize(svg, { USE_PROFILES: { svg: true, svgFilters: true } }) }
  } catch (error) {
    return { error: error && error.message ? error.message : String(error) }
  }
}

function remember(key, result) {
  if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value)
  cache.set(key, result)
}

function replacementFor(block, result) {
  const element = document.createElement(result.svg ? 'div' : 'pre')
  if (result.svg) {
    element.className = 'mermaid-diagram'
    element.innerHTML = result.svg
  } else {
    element.className = 'mermaid-error'
    element.textContent = result.error
  }
  if (block.dataset.line !== undefined) element.dataset.line = block.dataset.line
  return element
}

export async function renderDiagrams(container, { dark = false } = {}) {
  const call = ++latestCall
  const blocks = [...container.querySelectorAll('pre.mermaid')]
  if (!blocks.length) return

  const mermaid = await loadMermaid()
  const theme = dark ? 'dark' : 'light'

  for (const block of blocks) {
    if (call !== latestCall) return
    const source = block.textContent
    const key = `${theme}\n${source}`
    if (!cache.has(key)) {
      useTheme(mermaid, theme)
      remember(key, await renderSource(mermaid, source))
      if (call !== latestCall) return
    }
    if (block.isConnected) block.replaceWith(replacementFor(block, cache.get(key)))
  }
}
