import Offcanvas from 'bootstrap/js/dist/offcanvas'
import { describe, expect, it, vi } from 'vitest'
import AppShell from '../../admin/src/components/AppShell.vue'
import LanguageSelect from '../../admin/src/components/LanguageSelect.vue'
import ProviderButtons from '../../admin/src/components/ProviderButtons.vue'
import SideMenu from '../../admin/src/components/SideMenu.vue'
import UserSignIn from '../../admin/src/components/UserSignIn.vue'
import { ApiError } from '../../admin/src/api.ts'
import { useConfirm } from '../../admin/src/composables/useConfirm.ts'
import { session } from '../../admin/src/session.ts'
import type { User } from '../../admin/src/types.ts'
import { flushPromises, later, named, noticeTexts, refusal, render, routerAt, server, signIn } from './helpers.ts'

describe('SideMenu', () => {
  const menu = async (path = '/', user: Partial<User> = {}) => {
    await signIn(user)
    const router = await routerAt(path)
    return { router, root: render(SideMenu, { plugins: [router] }) }
  }
  const current = (root: ReturnType<typeof render>) => root.findAll('[aria-current=page]').map((a) => a.text())

  it.each([['admin', true], ['user', false]] as const)('montre l’administration au rôle %s : %s', async (role, shown) => {
    const { root } = await menu('/', { role })
    const links = root.findAll('a').map((a) => a.text())
    expect(['Publishing', 'Users', 'Activity log'].map((l) => links.includes(l))).toEqual([shown, shown, shown])
    expect(links).toContain('Pages')
  })
  it.each([['/', 'Dashboard'], ['/pages', 'Pages'], ['/pages/3/history', 'Pages'], ['/seo/pages/3', 'SEO and GEO'], ['/seo/settings', 'Site settings']])('situe %s dans « %s »', async (path, expected) => {
    expect(current((await menu(path)).root)).toEqual([expected])
  })
  it('ne marque aucune entrée pour une adresse qui commence seulement pareil', async () => {
    expect(current((await menu('/pagesx')).root)).toEqual([])
  })
  it('cherche le texte saisi, mais pas un texte vide', async () => {
    const { root, router } = await menu()
    await root.get('input').setValue('   ')
    await root.get('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    await root.get('input').setValue(' phare & mer ')
    await root.get('form').trigger('submit')
    await flushPromises()
    expect(router.currentRoute.value).toMatchObject({ name: 'search', query: { q: 'phare & mer' } })
  })
  it('se referme après un choix sur téléphone', async () => {
    const { root, router } = await menu()
    const Panel = Offcanvas as unknown as new (element: Element) => { show(): void }
    new Panel(root.element).show()
    const hidden = vi.fn()
    root.element.addEventListener('hide.bs.offcanvas', hidden)
    await router.push('/files')
    await flushPromises()
    expect(hidden).toHaveBeenCalledOnce()
  })
})

describe('AppShell', () => {
  const shell = async (user: Partial<User> = {}) => {
    await signIn(user)
    const router = await routerAt('/')
    return { router, root: render(AppShell, { plugins: [router], slots: { default: 'Contenu' } }) }
  }
  it('montre le compte, le menu et l’écran', async () => {
    const { root } = await shell({ username: 'ada' })
    expect(named(root, 'ada').attributes('href')).toBe('/account')
    expect([root.find('nav').exists(), root.get('main').text()]).toEqual([true, 'Contenu'])
  })
  it('cache le menu tant que le mot de passe provisoire n’est pas changé', async () => {
    const { root } = await shell({ mustChangePassword: true })
    expect([root.find('nav').exists(), root.get('main').text()]).toEqual([false, 'Contenu'])
  })
  it('mène au contenu depuis le lien d’évitement', async () => {
    const { root } = await shell()
    await named(root, 'Skip to content').trigger('click')
    expect(document.activeElement?.id).toBe('main')
  })
  it('déconnecte et conduit à la connexion', async () => {
    const { root, router } = await shell()
    const calls = server({ 'POST /logout': {} })
    await named(root, 'Log out').trigger('click')
    await flushPromises()
    expect([calls, session.user.value, router.currentRoute.value.path]).toEqual([[['POST /logout']], null, '/login'])
  })
  it('garde la personne connectée si la déconnexion échoue', async () => {
    const { root, router } = await shell()
    server({ 'POST /logout': refusal(500, 'server') })
    await named(root, 'Log out').trigger('click')
    await flushPromises()
    expect([session.user.value?.username, router.currentRoute.value.path]).toEqual(['ada', '/'])
    expect(noticeTexts()).toEqual([['danger', 'An error occurred. It has been recorded.']])
  })
})

describe('LanguageSelect', () => {
  const select = () => render(LanguageSelect, { props: { id: 'lang' } })
  it('change la langue du compte et la retient', async () => {
    await signIn()
    const calls = server({ 'PUT /account/locale': {} })
    const root = select()
    await root.get('select').setValue('fr')
    await flushPromises()
    expect(calls).toEqual([['PUT /account/locale', { locale: 'fr' }]])
    expect([document.documentElement.lang, session.user.value?.locale, localStorage.getItem('tercet-admin-locale')]).toEqual(['fr', 'fr', 'fr'])
    expect(root.emitted('changed')).toHaveLength(1)
  })
  it('change la langue sans appeler le serveur avant la connexion', async () => {
    await signIn(null)
    const calls = server({})
    await select().get('select').setValue('fr')
    await flushPromises()
    expect([calls, document.documentElement.lang]).toEqual([[], 'fr'])
  })
  it('garde la langue et signale l’échec si le serveur refuse', async () => {
    await signIn()
    server({ 'PUT /account/locale': refusal(500, 'server') })
    const root = select()
    await root.get('select').setValue('fr')
    await flushPromises()
    expect([document.documentElement.lang, localStorage.getItem('tercet-admin-locale')]).toEqual(['en', null])
    expect(root.emitted('failed')![0]![0]).toBeInstanceOf(ApiError)
    expect(root.emitted('changed')).toBeUndefined()
  })
})

describe('ProviderButtons', () => {
  const URL = 'https://accounts.google.com/o/oauth2?state=x'
  const leaving = () => vi.spyOn(window.location, 'assign').mockImplementation(() => {})
  it('ne montre que les services activés sur le serveur', async () => {
    await signIn(null, ['microsoft'])
    expect(render(ProviderButtons).text()).toBe('Continue with Microsoft')
    await signIn(null, [])
    expect(render(ProviderButtons).find('button').exists()).toBe(false)
  })
  it.each([['', {}], ['jeton', { token: 'jeton' }]])('part vers le service avec l’invitation « %s »', async (token, body) => {
    await signIn(null, ['google', 'microsoft'])
    const assign = leaving()
    const calls = server({ 'POST /auth/google': { url: URL } })
    const root = render(ProviderButtons, { props: { token } })
    await named(root, 'Continue with Google').trigger('click')
    // A second click would start another sign-in and cancel the first.
    expect(root.findAll('button').every((b) => b.attributes('disabled') !== undefined)).toBe(true)
    await flushPromises()
    expect(calls).toEqual([['POST /auth/google', body]])
    expect(assign).toHaveBeenCalledWith(URL)
  })
  it('reste sur place et redevient utilisable après un refus', async () => {
    await signIn(null, ['google'])
    const assign = leaving()
    server({ 'POST /auth/google': refusal(503, 'identity.unavailable') })
    const root = render(ProviderButtons)
    await root.get('button').trigger('click')
    await flushPromises()
    expect(root.emitted('failed')).toHaveLength(1)
    expect(assign).not.toHaveBeenCalled()
    expect(root.get('button').attributes('disabled')).toBeUndefined()
  })
})

describe('UserSignIn', () => {
  const google = { provider: 'google', label: 'ada@exemple.test', linked_at: '2026-01-05T12:00:00Z', last_login_at: null }
  const LIST = 'GET /users/7/identities'
  const LINK = 'https://site.test/admin/invitation#abc'
  const record = async () => {
    const root = render(UserSignIn, { props: { id: '7' } })
    await flushPromises()
    return root
  }
  const linkField = (root: ReturnType<typeof render>) => root.find('#invitation-link')

  it('montre les comptes déjà liés', async () => {
    server({ [LIST]: { identities: [google], invitation: null } })
    const root = await record()
    expect(root.get('li').text()).toContain('ada@exemple.test')
    expect(root.get('li').text()).toContain('Linked on Jan 5, 2026')
    expect(root.text()).not.toContain('No Google or Microsoft account')
  })
  it('crée un lien, l’affiche une fois et le copie', async () => {
    let invitation: string | null = null
    server({ [LIST]: () => ({ identities: [], invitation }), 'POST /users/7/invitation': () => { invitation = '2026-01-07T12:00:00Z'; return { url: LINK } } })
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const root = await record()
    expect(linkField(root).exists()).toBe(false)
    await named(root, 'Create a sign-in link').trigger('click')
    await flushPromises()
    expect((linkField(root).element as HTMLInputElement).value).toBe(LINK)
    expect(root.text()).toContain('A link is waiting, valid until Jan 7, 2026')
    await named(root, 'Copy').trigger('click')
    await flushPromises()
    expect(write).toHaveBeenCalledWith(LINK)
    expect(noticeTexts()).toEqual([['success', 'Link copied']])
  })
  it('sélectionne le lien si le navigateur interdit la copie', async () => {
    server({ [LIST]: { identities: [], invitation: null }, 'POST /users/7/invitation': { url: LINK } })
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('refusé'))
    const root = await record()
    await named(root, 'Create a sign-in link').trigger('click')
    await flushPromises()
    await named(root, 'Copy').trigger('click')
    await flushPromises()
    const field = linkField(root).element as HTMLInputElement
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, LINK.length])
    expect(noticeTexts()).toEqual([])
  })
  it('annule un lien en attente', async () => {
    let invitation: string | null = '2026-01-07T12:00:00Z'
    server({ [LIST]: () => ({ identities: [], invitation }), 'DELETE /users/7/invitation': () => { invitation = null; return {} } })
    const root = await record()
    await named(root, 'Cancel the link').trigger('click')
    await flushPromises()
    expect(root.text()).not.toContain('A link is waiting')
    expect(named(root, 'Create a sign-in link').exists()).toBe(true)
  })
  it('ne délie un compte qu’après accord', async () => {
    let identities = [google]
    const calls = server({ [LIST]: () => ({ identities, invitation: null }), 'DELETE /users/7/identities/google': () => { identities = []; return {} } })
    const root = await record()
    for (const [accepted, linked] of [[false, 1], [true, 0]] as const) {
      await named(root, 'Unlink Google').trigger('click')
      expect(useConfirm().question.value).toMatchObject({ title: 'Unlink Google', danger: true })
      useConfirm().reply(accepted)
      await flushPromises()
      expect(root.findAll('li')).toHaveLength(linked)
    }
    expect(calls.filter(([route]) => route.startsWith('DELETE'))).toHaveLength(1)
    expect(root.text()).toContain('No Google or Microsoft account is linked yet.')
  })
  it('n’envoie qu’une demande à la fois', async () => {
    const answer = later<unknown>()
    const calls = server({ [LIST]: { identities: [], invitation: null }, 'POST /users/7/invitation': () => answer.promise })
    const root = await record()
    const button = named(root, 'Create a sign-in link')
    // Two clicks before the display is updated.
    ;(button.element as HTMLElement).click()
    ;(button.element as HTMLElement).click()
    await flushPromises()
    expect(calls.filter(([route]) => route.startsWith('POST'))).toHaveLength(1)
    answer.resolve({ url: LINK })
    await flushPromises()
    expect(button.attributes('disabled')).toBeUndefined()
  })
  it('explique une panne et permet de réessayer', async () => {
    server({ [LIST]: refusal(500, 'server') })
    const root = await record()
    expect(root.get('[role=alert]').text()).toContain('An error occurred')
    server({ [LIST]: { identities: [], invitation: null } })
    await named(root, 'Try again').trigger('click')
    await flushPromises()
    expect([root.find('[role=alert]').exists(), root.text().includes('No Google or Microsoft account')]).toEqual([false, true])
  })
})
