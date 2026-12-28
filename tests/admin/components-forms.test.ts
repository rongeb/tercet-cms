import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import AiAssistant from '../../admin/src/components/AiAssistant.vue'
import FieldInput from '../../admin/src/components/FieldInput.vue'
import HtmlEditor from '../../admin/src/components/HtmlEditor.vue'
import ImageInput from '../../admin/src/components/ImageInput.vue'
import RepeatRows from '../../admin/src/components/RepeatRows.vue'
import SeoInput from '../../admin/src/components/SeoInput.vue'
import { useLibrary } from '../../admin/src/composables/useLibrary.ts'
import type { EditorOptions } from '../../admin/src/editor.ts'
import type { LibraryFile } from '../../admin/src/types.ts'
import { flushPromises, later, named, refusal, render, server } from './helpers.ts'

// Jodit needs a real browser: tests/e2e/editor.spec.ts covers it. Here, only what the component asks of it.
const { createEditor, handle } = vi.hoisted(() => {
  const handle = { set: vi.fn(), destroy: vi.fn() }
  return { handle, createEditor: vi.fn((_area: Element, _options: unknown) => handle) }
})
vi.mock('../../admin/src/editor.ts', () => ({ createEditor }))
afterEach(() => { createEditor.mockReset().mockImplementation(() => handle); handle.set.mockReset(); handle.destroy.mockReset() })
const editorOptions = () => createEditor.mock.lastCall![1] as EditorOptions

const value = (root: ReturnType<typeof render>) => root.props('modelValue' as never) as unknown
/** Elements announced with a field: help and error. */
const described = (root: ReturnType<typeof render>, selector: string) => (root.get(selector).attributes('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => root.get(`#${id}`).text())

describe('FieldInput', () => {
  const field = (def: object, modelValue: unknown, props = {}) => render(FieldInput, { props: { field: { help: false, ...def }, resource: 'pages', modelValue, ...props } })
  it('relie libellé, aide et erreur', () => {
    const root = field({ name: 'slug', type: 'text', help: true }, 'a', { error: 'Refusé' })
    expect(root.get('label').attributes('for')).toBe(root.get('input').attributes('id'))
    expect(described(root, 'input')).toEqual(['Refusé', 'Letters, digits and hyphens. Left empty, it is created from the title.'])
    expect(root.get('input').classes()).toContain('is-invalid')
  })
  it('traduit les options fixes et garde les libellés de la base', async () => {
    const root = field({ name: 'scope', type: 'select', options: [{ value: 'public' }, { value: 5, label: 'Alpha' }] }, 'public')
    expect(root.findAll('option').map((o) => o.text())).toEqual(['Public site', 'Alpha'])
    await root.get('select').setValue('5')
    // The type is kept: the server expects a number.
    expect(value(root)).toBe(5)
  })
  it('demande un choix quand la valeur n’est pas dans la liste', () => {
    const root = field({ name: 'space_id', type: 'select', options: [{ value: 5, label: 'Alpha' }] }, null)
    expect(root.findAll('option').map((o) => [o.text(), o.attributes('disabled') !== undefined])).toEqual([['Choose…', true], ['Alpha', false]])
  })
  it('rend un booléen pour une case à cocher', async () => {
    const root = field({ name: 'contact_form', type: 'checkbox' }, false)
    await root.get('input').setValue(true)
    expect(value(root)).toBe(true)
    expect(root.get('label').attributes('for')).toBe('contact_form')
  })
  it.each([['text', 'input'], ['textarea', 'textarea'], ['gps', 'textarea'], ['image', 'input']])('montre une valeur absente comme un champ vide (%s), puis rend la saisie', async (type, tag) => {
    const root = field({ name: 'title', type }, null)
    expect((root.get(tag).element as HTMLInputElement).value).toBe('')
    await root.get(tag).setValue('Bonjour')
    expect(value(root)).toBe('Bonjour')
  })
  it('n’invite pas le navigateur à remplir un nouveau mot de passe', () => {
    expect(field({ name: 'title', type: 'password' }, '').get('input').attributes()).toMatchObject({ type: 'password', autocomplete: 'new-password' })
  })
  it.each([['text', 'input', 'readonly'], ['textarea', 'textarea', 'readonly'], ['checkbox', 'input', 'disabled'], ['select', 'select', 'disabled']])('bloque la saisie en lecture seule (%s)', (type, tag, attribute) => {
    expect(field({ name: 'title', type }, '', { readonly: true }).get(tag).attributes(attribute)).toBeDefined()
  })
  it('charge l’éditeur pour un champ HTML', async () => {
    server({ 'GET /editor/templates': { templates: [] } })
    const root = field({ name: 'title', type: 'html' }, '<p>a</p>')
    await vi.dynamicImportSettled()
    await flushPromises()
    expect(editorOptions()).toMatchObject({ html: '<p>a</p>', label: 'Title' })
    expect((root.get('textarea#title').element as HTMLTextAreaElement).value).toBe('<p>a</p>')
  })
})

describe('HtmlEditor', () => {
  const editor = () => render(HtmlEditor, { props: { id: 'html', label: 'Contenu', modelValue: '<p>a</p>' } })
  const templates = [{ label: 'Deux colonnes', html: '<div></div>' }]
  it('échange le texte avec l’éditeur dans les deux sens', async () => {
    server({ 'GET /editor/templates': { templates } })
    const root = editor()
    await flushPromises()
    expect(editorOptions()).toMatchObject({ html: '<p>a</p>', label: 'Contenu', locale: 'en', templates })
    editorOptions().onChange('<p>b</p>')
    await flushPromises()
    expect(value(root)).toBe('<p>b</p>')
    await root.setProps({ modelValue: '<p>c</p>' } as never)
    expect(handle.set).toHaveBeenLastCalledWith('<p>c</p>')
    root.unmount()
    expect(handle.destroy).toHaveBeenCalledOnce()
  })
  it('s’ouvre sans modèle si leur liste est indisponible', async () => {
    server({ 'GET /editor/templates': refusal(500, 'server') })
    editor()
    await flushPromises()
    expect(editorOptions().templates).toEqual([])
  })
  it('laisse modifier le HTML à la main si l’éditeur ne démarre pas', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    createEditor.mockImplementation(() => { throw new Error('échec') })
    server({ 'GET /editor/templates': { templates } })
    const root = editor()
    await flushPromises()
    expect(root.text()).toContain('The editor could not load. You can edit the HTML here.')
    await root.get('textarea').setValue('<p>b</p>')
    expect(value(root)).toBe('<p>b</p>')
  })
  it('n’ouvre pas d’éditeur dans un écran déjà quitté', async () => {
    const answer = later<unknown>()
    server({ 'GET /editor/templates': () => answer.promise })
    editor().unmount()
    answer.resolve({ templates })
    await flushPromises()
    expect(createEditor).not.toHaveBeenCalled()
  })
})

describe('ImageInput', () => {
  const input = (modelValue: string) => render(ImageInput, { props: { id: 'image', modelValue } })
  it('n’affiche que les images du site', () => {
    expect(input('/filesbank/a.png').get('img').attributes('src')).toBe('/filesbank/a.png')
    for (const address of ['', 'https://ailleurs.test/a.png', '//ailleurs.test/a.png']) expect(input(address).find('img').exists(), address).toBe(false)
  })
  it('prend l’adresse de l’image choisie et garde l’ancienne après un abandon', async () => {
    const root = input('/filesbank/a.png')
    for (const [choice, expected] of [[null, '/filesbank/a.png'], [{ url: '/filesbank/b.png' }, '/filesbank/b.png']] as const) {
      await named(root, 'Choose from library').trigger('click')
      useLibrary().finish(choice as LibraryFile | null)
      await flushPromises()
      expect(value(root)).toBe(expected)
    }
  })
})

describe('SeoInput', () => {
  const input = (props: object) => render(SeoInput, { props: { name: 'title', label: 'Titre', modelValue: '', ...props } })
  it('compte les caractères utiles pendant la saisie', async () => {
    const root = input({ range: [30, 60] })
    expect(described(root, 'input')).toEqual(['0 characters (recommended: 30 to 60)'])
    await root.get('input').setValue('  é  ')
    expect(described(root, 'input')).toEqual(['1 character (recommended: 30 to 60)'])
    expect(value(root)).toBe('  é  ')
  })
  it('annonce l’erreur avant l’aide', () => {
    const root = input({ rows: 3, help: 'Aide', error: 'Refusé' })
    expect(described(root, 'textarea')).toEqual(['Refusé', 'Aide'])
    expect(root.get('label').attributes('for')).toBe(root.get('textarea').attributes('id'))
  })
  it('ne décrit rien sans aide ni erreur, et propose la bibliothèque pour une image', () => {
    expect(input({}).get('input').attributes('aria-describedby')).toBeUndefined()
    expect(named(input({ image: true }), 'Choose from library').exists()).toBe(true)
  })
})

describe('RepeatRows', () => {
  type Slot = { row: { q: string }; update: (change: object) => void }
  const rows = (modelValue: { q: string }[], props = {}) => render(RepeatRows, {
    props: { id: 'faq', label: 'Questions', addLabel: 'Ajouter', empty: { q: '' }, max: 3, modelValue, ...props },
    slots: { default: ({ row, update }: Slot) => h('input', { value: row.q, onInput: (e: Event) => update({ q: (e.target as HTMLInputElement).value }) }) },
  })
  it('ajoute une ligne neuve et y place le curseur, jusqu’au maximum', async () => {
    const root = rows([{ q: 'a' }])
    await named(root, 'Ajouter').trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(root.findAll('input')[1]!.element)
    await root.findAll('input')[1]!.setValue('b')
    await named(root, 'Ajouter').trigger('click')
    expect(value(root)).toEqual([{ q: 'a' }, { q: 'b' }, { q: '' }])
    expect(root.text()).not.toContain('Ajouter')
  })
  it('retire la bonne ligne et garde le focus dans le groupe', async () => {
    const root = rows([{ q: 'a' }, { q: 'b' }, { q: 'c' }])
    await named(root, 'Remove row 2').trigger('click')
    expect(value(root)).toEqual([{ q: 'a' }, { q: 'c' }])
    expect(document.activeElement?.id).toBe('faq')
  })
  it('montre l’erreur du groupe', () => expect(rows([], { error: 'Refusé' }).text()).toContain('Refusé'))
})

describe('AiAssistant', () => {
  const values = { title: 'Ancien', description: '', summary: 'Résumé', og_title: '', og_description: '' }
  const suggestion = { title: 'Nouveau', description: 'Décrit', summary: 'Résumé', og_title: '', og_description: '', faq: [{ question: 'Où ?', answer: 'Ici' }], advice: ['Ajoutez une date'] }
  const ROUTE = 'POST /seo/pages/3/suggestions'
  const assistant = (visible = true) => render(AiAssistant, { props: { pageId: 3, visible, values } })
  const asked = async () => {
    const root = assistant()
    await named(root, 'Suggest texts').trigger('click')
    await flushPromises()
    return root
  }

  it('n’envoie rien avant la demande et prévient si le texte n’est pas publié', () => {
    const calls = server({})
    const root = assistant(false)
    expect(root.text()).toContain('The current text of this page is not published yet.')
    expect(assistant().text()).not.toContain('not published yet')
    expect(calls).toEqual([])
  })
  it('bloque une seconde demande pendant la réponse', async () => {
    const answer = later<unknown>()
    server({ [ROUTE]: () => answer.promise })
    const root = assistant()
    await named(root, 'Suggest texts').trigger('click')
    expect(root.get('button').attributes('disabled')).toBeDefined()
    expect(root.text()).toContain('Reading the page…')
    answer.resolve({ suggestion })
    await flushPromises()
    expect(named(root, 'Suggest again').attributes('disabled')).toBeUndefined()
  })
  it('ne propose que ce qui change', async () => {
    server({ [ROUTE]: { suggestion } })
    const root = await asked()
    expect(root.findAll('strong').map((s) => s.text())).toEqual(['Title', 'Description', 'Où ?'])
    expect(root.text()).toMatch(/Now:\s*Ancien/)
    expect(root.text()).toMatch(/Now:\s*empty/)
    expect(root.text()).toContain('Ajoutez une date')
  })
  it('ne transmet que ce qui est accepté', async () => {
    server({ [ROUTE]: { suggestion } })
    const root = await asked()
    await named(root, 'Use the suggestion for Title').trigger('click')
    expect(root.get('[role=status]').text()).toBe('Copied to the form. Save the page to keep it.')
    await named(root, 'Ignore the suggestion for Description').trigger('click')
    expect(root.get('[role=status]').text()).toBe('')
    await named(root, 'Use the suggestion for Où ?').trigger('click')
    expect(root.emitted()).toMatchObject({ text: [['title', 'Nouveau']], question: [[{ question: 'Où ?', answer: 'Ici' }]] })
    expect(root.text()).toContain('All suggestions have been handled.')
  })
  it('explique un refus et permet de recommencer', async () => {
    server({ [ROUTE]: refusal(503, 'ai.busy') })
    const root = await asked()
    expect(root.get('[role=alert]').text()).toBe('The AI service is busy. Try again in a few minutes.')
    server({ [ROUTE]: { suggestion } })
    await named(root, 'Suggest texts').trigger('click')
    await flushPromises()
    expect(root.find('[role=alert]').exists()).toBe(false)
    expect(root.findAll('strong')).toHaveLength(3)
  })
})
