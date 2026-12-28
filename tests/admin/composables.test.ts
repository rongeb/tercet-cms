import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive } from 'vue'
import { RouterView, createMemoryHistory, createRouter } from 'vue-router'
import { ApiError, api } from '../../admin/src/api.ts'
import { useConfirm } from '../../admin/src/composables/useConfirm.ts'
import { useLoad } from '../../admin/src/composables/useLoad.ts'
import { useNotify } from '../../admin/src/composables/useNotify.ts'
import { usePublish } from '../../admin/src/composables/usePublish.ts'
import { useSubmit } from '../../admin/src/composables/useSubmit.ts'
import { useUnsaved } from '../../admin/src/composables/useUnsaved.ts'
import { i18n } from '../../admin/src/i18n.ts'
import { flushPromises, later, noticeTexts, render, withSetup } from './helpers.ts'

const { user } = vi.hoisted(() => ({ user: { value: { id: 1 } as { id: number } | null } }))
vi.mock('../../admin/src/session.ts', () => ({ session: { user } }))
afterEach(() => { user.value = { id: 1 } })

describe('useLoad', () => {
  it('ignore une réponse arrivée après une demande plus récente', async () => {
    const answers = [later<string>(), later<string>()]
    let n = 0
    const loaded = vi.fn()
    const { result: { data, reload } } = withSetup(() => useLoad(() => answers[n++]!.promise, loaded))
    void reload()
    answers[1]!.resolve('récente')
    await flushPromises()
    answers[0]!.resolve('ancienne')
    await flushPromises()
    expect(data.value).toBe('récente')
    expect(loaded.mock.calls).toEqual([['récente']])
  })
  it('montre l’erreur, garde les données, puis l’efface au nouvel essai', async () => {
    const load = vi.fn<() => Promise<string>>().mockResolvedValueOnce('a').mockRejectedValueOnce(new ApiError(0, { error: { code: 'network' } })).mockResolvedValueOnce('b')
    const { result: { data, error, reload } } = withSetup(() => useLoad(load))
    await flushPromises()
    await reload()
    expect([data.value, error.value]).toEqual(['a', i18n.global.t('errors.network')])
    await reload()
    expect([data.value, error.value]).toEqual(['b', ''])
  })
  it('oublie une réponse arrivée après le départ', async () => {
    const answer = later<string>()
    const loaded = vi.fn()
    withSetup(() => useLoad(() => answer.promise, loaded)).unmount()
    answer.resolve('trop tard')
    await flushPromises()
    expect(loaded).not.toHaveBeenCalled()
  })
})

describe('useSubmit', () => {
  it('n’envoie qu’une fois à la fois', async () => {
    const answer = later<void>()
    const action = vi.fn(() => answer.promise)
    const { result: { busy, submit } } = withSetup(useSubmit)
    const first = submit(action)
    expect([busy.value, await submit(action)]).toEqual([true, false])
    answer.resolve()
    expect([await first, busy.value]).toEqual([true, false])
    expect(action).toHaveBeenCalledOnce()
  })
  it('place le focus sur le premier champ refusé, même replié, et annonce les erreurs sans champ', async () => {
    document.body.innerHTML = '<details><input id="slug"></details>'
    const { result: { submit, errorOf } } = withSetup(useSubmit)
    expect(await submit(async () => { throw new ApiError(422, { errors: { slug: { code: 'slug' }, absent: { code: 'gone' } } }) })).toBe(false)
    expect(document.activeElement?.id).toBe('slug')
    expect(document.querySelector('details')!.open).toBe(true)
    expect([errorOf('slug'), errorOf('autre')]).toEqual([i18n.global.t('errors.slug'), ''])
    expect(noticeTexts()).toEqual([['danger', `${i18n.global.t('common.fixErrors')} ${i18n.global.t('errors.gone')}`]])
    expect(await submit(async () => {})).toBe(true)
    expect(errorOf('slug')).toBe('')
  })
  it('annonce une erreur générale sans marquer de champ, puis se libère', async () => {
    const { result: { busy, submit, errorOf } } = withSetup(useSubmit)
    expect(await submit(async () => { throw new ApiError(403, { error: { code: 'forbidden' } }) })).toBe(false)
    expect(noticeTexts()).toEqual([['danger', 'Only administrators can do this']])
    expect([errorOf('slug'), busy.value]).toEqual(['', false])
  })
})

describe('useUnsaved', () => {
  async function form() {
    const values = reactive({ title: 'a' })
    let markSaved!: () => void
    const Form = defineComponent({ setup() { ({ markSaved } = useUnsaved(() => values)); markSaved(); return () => null } })
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/form/:id', component: Form }, { path: '/other', component: { render: () => null } }] })
    await router.push('/form/1')
    const wrapper = render({ render: () => h(RouterView) }, { plugins: [router] })
    await nextTick()
    return { values, router, markSaved, unmount: () => wrapper.unmount(), ...useConfirm() }
  }
  const unload = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented }

  it('laisse partir sans question si rien n’a changé', async () => {
    const { router, question } = await form()
    expect(unload()).toBe(false)
    await router.push('/other')
    expect([question.value, router.currentRoute.value.path]).toEqual([null, '/other'])
  })
  // Another screen, another item of the same screen, another choice of the same item.
  it.each(['/other', '/form/2', '/form/1?page=2'])('demande avant de partir vers %s', async (target) => {
    const { values, router, question, reply } = await form()
    values.title = 'b'
    expect(unload()).toBe(true)
    const refused = router.push(target)
    await flushPromises()
    expect(question.value?.title).toBe(i18n.global.t('unsaved.title'))
    reply(false)
    await refused
    expect(router.currentRoute.value.fullPath).toBe('/form/1')
    const accepted = router.push(target)
    await flushPromises()
    reply(true)
    await accepted
    expect(router.currentRoute.value.fullPath).toBe(target)
    // The loss is accepted: the browser does not ask again.
    expect(unload()).toBe(false)
  })
  it('ne demande plus rien après l’enregistrement', async () => {
    const { values, router, markSaved, question } = await form()
    values.title = 'b'
    markSaved()
    await router.push('/form/2')
    expect([question.value, router.currentRoute.value.path]).toEqual([null, '/form/2'])
  })
  it('ne demande rien pour une ancre de la même page', async () => {
    const { values, router, question } = await form()
    values.title = 'b'
    await router.push('/form/1#faq')
    expect([question.value, router.currentRoute.value.fullPath]).toEqual([null, '/form/1#faq'])
  })
  it('laisse partir vers la connexion quand la session est perdue', async () => {
    const { values, router, question } = await form()
    values.title = 'b'
    user.value = null
    await router.push('/other')
    expect([question.value, router.currentRoute.value.path]).toEqual([null, '/other'])
  })
  it('ne surveille plus la fermeture de l’onglet après le départ', async () => {
    const { values, unmount } = await form()
    values.title = 'b'
    unmount()
    expect(unload()).toBe(false)
  })
})

describe('usePublish', () => {
  const page = { id: 1, title: 'A' }
  const linked = [{ id: 2, title: 'B' }]

  it('publie les pages liées seulement après accord', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValueOnce({ published: false, linked }).mockResolvedValueOnce({ published: true, linked: [] })
    const { result: { publish, busy } } = withSetup(usePublish)
    const { question, reply } = useConfirm()
    const done = publish(page)
    await flushPromises()
    expect(question.value?.text).toContain('B')
    expect(put).toHaveBeenCalledTimes(1)
    reply(true)
    expect(await done).toBe(true)
    expect(put.mock.calls).toEqual([['/publishing/1', { with: [] }], ['/publishing/1', { with: [2] }]])
    expect(useNotify().notices.value.map((n) => n.text)).toEqual([i18n.global.t('publishing.published', { name: 'A, B' })])
    expect(busy.value).toBe(false)
  })
  it('ne publie rien après un refus', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValue({ published: false, linked })
    const { result: { publish } } = withSetup(usePublish)
    const done = publish(page)
    await flushPromises()
    useConfirm().reply(false)
    expect(await done).toBe(false)
    expect(put).toHaveBeenCalledTimes(1)
    expect(useNotify().notices.value).toEqual([])
  })
  it('signale une panne sans annoncer de succès', async () => {
    vi.spyOn(api, 'put').mockRejectedValue(new ApiError(0, { error: { code: 'network' } }))
    const { result: { publish } } = withSetup(usePublish)
    expect(await publish(page)).toBe(false)
    expect(useNotify().notices.value.map((n) => n.kind)).toEqual(['danger'])
  })
  it('redemande l’accord si la liste des pages liées s’allonge', async () => {
    const put = vi.spyOn(api, 'put').mockResolvedValueOnce({ published: false, linked }).mockResolvedValueOnce({ published: false, linked: [{ id: 3, title: 'C' }] }).mockResolvedValueOnce({ published: true, linked: [] })
    const { result: { publish } } = withSetup(usePublish)
    const { question, reply } = useConfirm()
    const done = publish(page)
    await flushPromises()
    reply(true)
    await flushPromises()
    expect(question.value?.text).toContain('B, C')
    reply(true)
    expect(await done).toBe(true)
    expect(put.mock.lastCall).toEqual(['/publishing/1', { with: [2, 3] }])
  })
  it('retire une page après accord seulement', async () => {
    const remove = vi.spyOn(api, 'remove').mockResolvedValue({})
    const { result: { unpublish } } = withSetup(usePublish)
    const { question, reply } = useConfirm()
    const refused = unpublish(page)
    expect(question.value).toMatchObject({ title: 'Unpublish “A”?', danger: true })
    reply(false)
    expect([await refused, remove.mock.calls]).toEqual([false, []])
    const accepted = unpublish(page)
    reply(true)
    expect([await accepted, remove.mock.calls]).toEqual([true, [['/publishing/1']]])
    expect(noticeTexts()).toEqual([['success', '“A” is no longer published']])
  })
})
