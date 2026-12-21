import { EditorState } from '@codemirror/state'
import {
  EditorView,
  keymap,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightSpecialChars,
  rectangularSelection,
  crosshairCursor,
} from '@codemirror/view'
import { history, defaultKeymap, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting, indentOnInput } from '@codemirror/language'
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { yamlFrontmatter } from '@codemirror/lang-yaml'
import { languages } from '@codemirror/language-data'
import { tags } from '@lezer/highlight'

const highlightStyle = HighlightStyle.define([
  { tag: tags.heading1, fontWeight: '700', fontSize: '1.15em' },
  { tag: tags.heading2, fontWeight: '700', fontSize: '1.08em' },
  { tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: '700' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--link)' },
  { tag: tags.monospace, color: 'var(--code-text)' },
  { tag: tags.quote, color: 'var(--muted)' },
  { tag: [tags.processingInstruction, tags.contentSeparator, tags.labelName], color: 'var(--marker)' },
  { tag: [tags.meta, tags.comment], color: 'var(--hl-comment)' },
  { tag: [tags.keyword, tags.operatorKeyword, tags.modifier], color: 'var(--hl-keyword)' },
  { tag: [tags.string, tags.regexp, tags.special(tags.string)], color: 'var(--hl-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--hl-number)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--hl-title)' },
  { tag: [tags.typeName, tags.className, tags.standard(tags.variableName)], color: 'var(--hl-type)' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--hl-attr)' },
  { tag: [tags.tagName], color: 'var(--hl-keyword)' },
  { tag: tags.invalid, color: 'var(--danger)' },
])

function buildExtensions(onChange) {
  return [
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    indentOnInput(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    rectangularSelection(),
    crosshairCursor(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: 'false', 'aria-label': 'Editor' }),
    yamlFrontmatter({ content: markdown({ base: markdownLanguage, codeLanguages: languages }) }),
    syntaxHighlighting(highlightStyle),
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) onChange()
    }),
  ]
}

export function createEditor(parent, onChange) {
  const extensions = buildExtensions(onChange)
  const view = new EditorView({ parent, state: EditorState.create({ extensions }) })
  const scroller = view.scrollDOM

  function visibleTop() {
    return scroller.getBoundingClientRect().top - view.documentTop
  }

  function topLine() {
    const top = Math.max(0, visibleTop())
    const block = view.lineBlockAtHeight(top)
    const line = view.state.doc.lineAt(block.from).number - 1
    const fraction = block.height > 0 ? (top - block.top) / block.height : 0
    return line + Math.min(1, Math.max(0, fraction))
  }

  function scrollToLine(line) {
    if (line <= 0) {
      scroller.scrollTop = 0
      return
    }
    const doc = view.state.doc
    const whole = Math.min(doc.lines - 1, Math.max(0, Math.floor(line)))
    const block = view.lineBlockAt(doc.line(whole + 1).from)
    const target = block.top + (line - whole) * block.height
    const offset = scroller.scrollTop - visibleTop()
    scroller.scrollTop = target + offset
  }

  return {
    view,
    scroller,
    getText: () => view.state.doc.toString(),
    setText: (text) => view.setState(EditorState.create({ doc: text, extensions })),
    lineCount: () => view.state.doc.lines,
    focus: () => view.focus(),
    undo: () => undo(view),
    redo: () => redo(view),
    topLine,
    scrollToLine,
  }
}
