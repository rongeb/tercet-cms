import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { ApiError } from '../../admin/src/api.ts'
import { useConfirm } from '../../admin/src/composables/useConfirm.ts'
import { useDelete } from '../../admin/src/composables/useDelete.ts'
import { useFormat } from '../../admin/src/composables/useFormat.ts'
import { useLibrary } from '../../admin/src/composables/useLibrary.ts'
import { useMessage } from '../../admin/src/composables/useMessage.ts'
import { useNotify } from '../../admin/src/composables/useNotify.ts'
import { useProblem } from '../../admin/src/composables/useProblem.ts'
import { useSourceCopy } from '../../admin/src/composables/useSourceCopy.ts'
import { applyLocale } from '../../admin/src/i18n.ts'
import type { LibraryFile, ResourceData, Row } from '../../admin/src/types.ts'
import { flushPromises, later, noticeTexts, refusal, routerAt, server, withSetup } from './helpers.ts'

describe('useConfirm', () => {
  const ask = (title: string) => useConfirm().confirm({ title, accept: 'Oui', refuse: 'Non' })
  it('rend la réponse et ferme la question', async () => {
    const answer = ask('A')
    expect(useConfirm().question.value?.title).toBe('A')
    useConfirm().reply(true)
    expect([await answer, useConfirm().question.value]).toEqual([true, null])
  })
  it('refuse la question en cours quand une autre la remplace', async () => {
    const first = ask('A')
    const second = ask('B')
    expect([await first, useConfirm().question.value?.title]).toEqual([false, 'B'])
    useConfirm().reply(true)
    expect(await second).toBe(true)
  })
})

describe('useNotify', () => {
  it('retire un succès après 6 secondes, mais garde une erreur', () => {
    vi.useFakeTimers()
    const notify = useNotify()
    notify.success('fait')
    notify.failure('panne')
    vi.advanceTimersByTime(5999)
    expect(noticeTexts()).toEqual([['success', 'fait'], ['danger', 'panne']])
    vi.advanceTimersByTime(1)
    expect(noticeTexts()).toEqual([['danger', 'panne']])
    vi.advanceTimersByTime(60_000)
    expect(noticeTexts()).toHaveLength(1)
  })
  it('garde les quatre messages les plus récents', () => {
    for (const text of ['1', '2', '3', '4', '5']) useNotify().failure(text)
    expect(noticeTexts().map(([, text]) => text)).toEqual(['2', '3', '4', '5'])
  })
})

describe('useMessage', () => {
  it('traduit les codes du serveur avec leurs valeurs', () => {
    const { result: { text } } = withSetup(useMessage)
    expect(text({ code: 'max', params: { max: 80 } })).toBe('80 characters at most')
    applyLocale('fr')
    expect(text({ code: 'max', params: { max: 80 } })).toContain('80')
    expect(text({ code: 'max', params: { max: 80 } })).not.toContain('characters')
  })
  it('remplace un code inconnu par un message général', () => {
    const { result: { text } } = withSetup(useMessage)
    expect(text({ code: 'inconnu' })).toBe('This value is not valid')
  })
  it('réunit les erreurs des champs sans les répéter', () => {
    const { result: { describe } } = withSetup(useMessage)
    expect(describe(new ApiError(422, { errors: { a: { code: 'required' }, b: { code: 'required' }, c: { code: 'gone' } } }))).toBe('This field is required This item no longer exists')
  })
  it('ne montre pas le détail d’une erreur imprévue, mais le garde dans la console', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { result: { report } } = withSetup(useMessage)
    const bug = new TypeError('x is undefined')
    report(bug)
    expect(noticeTexts()).toEqual([['danger', 'An error occurred. It has been recorded.']])
    expect(log).toHaveBeenCalledWith(bug)
  })
})

describe('useDelete', () => {
  it('ne supprime rien sans accord', async () => {
    const calls = server({})
    const { result: remove } = withSetup(useDelete)
    const done = remove('/pages/3', 'Accueil', 'Ses sections aussi')
    expect(useConfirm().question.value).toMatchObject({ title: 'Delete “Accueil”?', text: 'This cannot be undone.', warning: 'Ses sections aussi', danger: true })
    useConfirm().reply(false)
    expect([await done, calls, noticeTexts()]).toEqual([false, [], []])
  })
  it('supprime après accord et le confirme', async () => {
    const calls = server({ 'DELETE /pages/3': {} })
    const { result: remove } = withSetup(useDelete)
    const done = remove('/pages/3', 'Accueil')
    useConfirm().reply(true)
    expect([await done, calls, noticeTexts()]).toEqual([true, [['DELETE /pages/3']], [['success', 'Deleted']]])
  })
  it('explique un refus du serveur', async () => {
    server({ 'DELETE /pages/3': refusal(403, 'deleteLive') })
    const { result: remove } = withSetup(useDelete)
    const done = remove('/pages/3', 'Accueil')
    useConfirm().reply(true)
    expect(await done).toBe(false)
    expect(noticeTexts()).toEqual([['danger', 'Only an administrator can delete a page that is online. It must be unpublished first.']])
  })
})

describe('useFormat', () => {
  it('écrit les dates dans la langue choisie', () => {
    const { result: { date } } = withSetup(useFormat)
    const value = new Date(2026, 1, 5, 14, 30).toISOString()
    // Day before month and 24-hour clock, in English too.
    expect(date(value)).toMatch(/^5 Feb 2026.*14:30$/)
    expect(date(null)).toBe('Never')
    applyLocale('fr')
    expect(date(value)).toMatch(/^5 févr\. 2026.*14:30$/)
  })
  it.each([[1500, '1.5 kB', '1,5 ko'], [45_000, '45 kB', '45 ko'], [2_340_000, '2.3 MB', '2,3 Mo']])('écrit une taille de %i octets', (bytes, en, fr) => {
    const { result: { size } } = withSetup(useFormat)
    const plain = () => size(bytes).replace(/\s/g, ' ')
    expect(plain()).toBe(en)
    applyLocale('fr')
    expect(plain()).toBe(fr)
  })
})

describe('useLibrary', () => {
  const file = { id: 1, url: '/filesbank/a.png' } as LibraryFile
  it('rend l’image choisie et ferme la fenêtre', async () => {
    const { pick, open, finish } = useLibrary()
    const choice = pick()
    expect(open.value).toBe(true)
    finish(file)
    expect([await choice, open.value]).toEqual([file, false])
  })
  it('abandonne le premier choix si un autre champ ouvre la fenêtre', async () => {
    const { pick, finish } = useLibrary()
    const [first, second] = [pick(), pick()]
    expect(await first).toBeNull()
    finish(file)
    expect(await second).toBe(file)
  })
  it('ne propose que les images', async () => {
    server({ 'GET /files': { files: [{ id: 1, image: true }, { id: 2, image: false }] } })
    expect((await useLibrary().images()).map((f) => f.id)).toEqual([1])
  })
})

describe('useProblem', () => {
  const at = async (path: string) => withSetup(useProblem, [await routerAt(path)]).result
  it('traduit un refus de Google ou Microsoft', async () => {
    expect(await at('/login?problem=identity.cancelled')).toBe('Sign-in was cancelled')
  })
  // The address can be written by anyone: it must not choose the text displayed.
  it.each(['/login', '/login?problem=forbidden', '/login?problem=Appelez%20le%200800', '/login?problem=identity.a&problem=identity.b', '/login?problem=identity.cancelled%20x'])('n’affiche rien pour %s', async (path) => {
    expect(await at(path)).toBe('')
  })
})

describe('useSourceCopy', () => {
  const original = (values: Row, sourceUrl = '/a'): ResourceData => ({ readonly: false, preview: true, draft: true, sourceUrl, fields: [], values: { type: 'link', source_id: 0, section_id: 0, position: 0, ...values } })
  const route = (id: number) => `GET /contents/new?type=link&source_id=${id}`
  const start = (typed: Row = {}) => {
    const values: Row = reactive({ type: 'link', source_id: null, section_id: 7, position: 4, title: '', html: '', ...typed })
    return { values, ...withSetup(() => useSourceCopy(values)).result, ...useConfirm() }
  }
  it('copie les champs de l’original, sauf l’emplacement', async () => {
    server({ [route(5)]: original({ title: 'Alpha', html: '<p>a</p>' }) })
    const { values, choose, sourceUrl, question } = start()
    await choose(5)
    expect(values).toEqual({ type: 'link', source_id: 5, section_id: 7, position: 4, title: 'Alpha', html: '<p>a</p>' })
    expect([sourceUrl.value, question.value]).toEqual(['/a', null])
  })
  it('remplace une copie intacte sans question, mais demande si elle a été retouchée', async () => {
    server({ [route(5)]: original({ title: 'Alpha', html: 'a' }), [route(6)]: original({ title: 'Beta', html: 'b' }, '/b'), [route(8)]: original({ title: 'Gamma', html: 'c' }, '/c') })
    const { values, choose, question, reply, sourceUrl } = start()
    await choose(5)
    await choose(6)
    expect([values.title, question.value]).toEqual(['Beta', null])
    values.title = 'Mon titre'
    const kept = choose(8)
    await flushPromises()
    expect(question.value?.title).toBe('Replace the text with a copy of this content?')
    reply(false)
    await kept
    // The link leads to the new original, the text stays that of the person.
    expect([values.title, values.html, values.source_id, sourceUrl.value]).toEqual(['Mon titre', 'b', 8, '/c'])
    const replaced = choose(8)
    await flushPromises()
    reply(true)
    await replaced
    expect([values.title, values.html]).toEqual(['Gamma', 'c'])
  })
  it('protège le texte d’un contenu déjà enregistré, pas celui d’un nouveau', async () => {
    server({ [route(5)]: original({ title: 'Alpha', html: 'a' }) })
    const saved = original({ title: 'Ancien', html: '' }, '/ancien')
    for (const [fresh, asked] of [[false, true], [true, false]] as const) {
      const { choose, loaded, question, reply, sourceUrl } = start({ title: 'Ancien' })
      loaded(saved, fresh)
      expect(sourceUrl.value).toBe('/ancien')
      const done = choose(5)
      await flushPromises()
      expect(question.value !== null).toBe(asked)
      reply(false)
      await done
    }
  })
  it('ignore l’original dont la réponse arrive après un autre choix', async () => {
    const slow = later<ResourceData>()
    server({ [route(5)]: () => slow.promise, [route(6)]: original({ title: 'Beta' }) })
    const { values, choose } = start()
    const first = choose(5)
    await choose(6)
    slow.resolve(original({ title: 'Alpha' }))
    await first
    expect([values.source_id, values.title]).toEqual([6, 'Beta'])
  })
  it('ne change rien si l’original n’existe plus', async () => {
    server({ [route(5)]: refusal(404, 'notFound') })
    const { values, choose } = start({ title: 'Mon titre' })
    await choose(5)
    expect([values.source_id, values.title]).toEqual([null, 'Mon titre'])
    expect(noticeTexts()).toEqual([['danger', 'This item does not exist']])
  })
})
