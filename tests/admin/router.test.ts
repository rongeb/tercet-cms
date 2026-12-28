import { beforeEach, describe, expect, it, vi } from 'vitest'

type User = { role?: string; mustChangePassword?: boolean } | null
let answer: () => Response
/** Fresh modules for each test: the session is kept in memory by the module. */
async function visit(path: string, user?: User) {
  if (user !== undefined) answer = () => Response.json({ user: user && { id: 1, username: 'a', role: 'user', locale: null, mustChangePassword: false, ...user }, csrf: 'x', defaultLocale: 'en' })
  const [{ router }, { startup }] = await Promise.all([import('../../admin/src/router.ts'), import('../../admin/src/startup.ts')])
  await router.push(path).catch(() => {})
  return { router, startup, at: () => router.currentRoute.value.fullPath }
}
beforeEach(() => {
  vi.resetModules()
  sessionStorage.clear()
  vi.stubGlobal('fetch', async () => answer())
})

describe('gardes du routeur', () => {
  it.each<[string, User, string, string]>([
    ['un visiteur vers la connexion, avec la page demandée', null, '/files', '/login?next=/files'],
    ['un visiteur de l’accueil vers la connexion', null, '/', '/login'],
    ['une personne connectée hors de la page de connexion', {}, '/login', '/'],
    ['un mot de passe provisoire vers le compte', { mustChangePassword: true }, '/pages', '/account'],
    ['un utilisateur hors du journal', {}, '/audit', '/'],
    ['un utilisateur hors de la liste des comptes', {}, '/users', '/'],
    ['un utilisateur hors de la fiche d’un compte', {}, '/users/3', '/'],
    ['un administrateur vers le journal', { role: 'admin' }, '/audit', '/audit'],
  ])('conduit %s', async (_name, user, path, expected) => {
    expect((await visit(path, user)).at()).toBe(expected)
  })
  it('signale une panne de l’API, puis ouvre la page demandée au nouvel essai', async () => {
    answer = () => new Response('{}', { status: 503 })
    const { startup, at } = await visit('/files')
    expect(startup.failure.value).toBe('server')
    answer = () => Response.json({ user: { id: 1, username: 'a', role: 'user', locale: null, mustChangePassword: false }, csrf: 'x', defaultLocale: 'en' })
    await startup.retry()
    expect([startup.failure.value, at()]).toEqual([null, '/files'])
  })
})
