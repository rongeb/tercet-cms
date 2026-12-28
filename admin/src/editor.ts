import 'jodit/es2021/jodit.min.css'
import { Jodit } from 'jodit/es2021/jodit.min.js'
import type { LibraryFile } from './types.ts'

export interface EditorOptions {
  html: string
  locale: string
  label: string
  templates: { label: string; html: string }[]
  texts: { library: string; templates: string; noTemplate: string }
  pick: () => Promise<LibraryFile | null>
  onChange: (html: string) => void
}
export interface HtmlEditorHandle { set: (html: string) => void; destroy: () => void }

const escape = (value: string) => value.replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`)

/** Jodit set up to keep the site's HTML as is and to load nothing from anywhere but this server. */
export function createEditor(element: HTMLTextAreaElement, { html, locale, label, templates, texts, pick, onChange }: EditorOptions): HtmlEditorHandle {
  const editor = Jodit.make(element, {
    language: locale, minHeight: 360, height: 480, toolbarAdaptive: false, showCharsCounter: false, showXPathInStatusbar: true,
    cleanHTML: { fillEmptyParagraph: false, removeEmptyElements: false, replaceOldTags: false },
    // These tools are downloaded from a third party by default.
    beautifyHTML: false, sourceEditor: 'area', spellcheck: true,
    uploader: { insertImageAsBase64URI: false },
    disablePlugins: ['ai-assistant', 'speech-recognize', 'powered-by-jodit', 'about', 'file', 'video'],
    askBeforePasteHTML: false, askBeforePasteFromWord: false, defaultActionOnPaste: 'insert_clear_html',
    buttons: ['source', '|', 'undo', 'redo', '|', 'paragraph', 'bold', 'italic', 'underline', 'eraser', '|', 'ul', 'ol', 'align', '|', 'link', 'table', 'library', 'templates', '|', 'find', 'fullsize'],
    controls: {
      library: { icon: 'image', tooltip: texts.library, exec: (e: Jodit) => { void insertImage(e) } },
      templates: {
        text: texts.templates, tooltip: texts.templates,
        list: templates.length ? Object.fromEntries(templates.map((tpl, i) => [`t${i}`, tpl.label])) : { none: texts.noTemplate },
        childTemplate: (_e: unknown, _key: string, value: string) => escape(value),
        exec: (e: Jodit, _node: unknown, { control }: { control: { args?: unknown[] } }) => {
          const found = templates[Number(String(control.args?.[0] ?? '').slice(1))]
          if (!found) return false
          e.s.insertHTML(found.html)
          return undefined
        },
      },
    },
  } as never)

  async function insertImage(e: Jodit) {
    // The picker window takes the focus: the insertion point is saved, then restored.
    e.s.save()
    const file = await pick()
    if (e.isDestructed) return
    e.s.focus()
    e.s.restore()
    if (file) e.s.insertHTML(`<img src="${escape(file.url)}" alt="${escape(file.label)}" class="img-fluid">`)
  }

  editor.editor.setAttribute('aria-label', label)
  // Jodit slightly rewrites the HTML it receives, sometimes afterwards. As long as the person has done nothing, the original is kept.
  let [original, untouched, last, touched] = [html, '', html, false]
  const load = (value: string) => {
    ;[original, last, touched] = [value, value, false]
    editor.value = value
    untouched = editor.value
  }
  const emit = () => {
    if (!touched) { untouched = editor.value; return }
    const value = editor.value === untouched ? original : editor.value
    if (value === last) return
    last = value
    onChange(value)
  }
  load(html)
  for (const type of ['pointerdown', 'keydown', 'beforeinput', 'drop']) editor.container.addEventListener(type, () => { touched = true }, true)
  editor.events.on('change', emit)
  // Jodit reports typing with a slight delay: submitting the form or clicking one of its buttons (preview) first retrieves all the text, already formatted.
  const { form } = element
  const flush = () => { editor.setEditorValue(); emit() }
  const click = (event: Event) => { if (!editor.container.contains(event.target as Node)) flush() }
  form?.addEventListener('submit', flush, true)
  form?.addEventListener('click', click, true)
  return {
    set(value) { if (value !== last) load(value) },
    destroy() { form?.removeEventListener('submit', flush, true); form?.removeEventListener('click', click, true); editor.destruct() },
  }
}
