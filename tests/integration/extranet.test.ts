import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../../src/security/password.ts'
import { PASSWORD, add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let hash = ''
let alpha = 0
beforeAll(async () => {
  ctx = await start()
  hash = await hashPassword(PASSWORD)
  alpha = await add(ctx.db, 'spaces', { name: 'Alpha', token: 'jeton-alpha' })
  const beta = await add(ctx.db, 'spaces', { name: 'Bêta', token: 'jeton-beta' })
  await add(ctx.db, 'spaces', { name: 'Vide', token: 'jeton-vide' })
  await addPage(ctx.db, { slug: 'echanges', title: 'Échanges', scope: 'private', space_id: alpha, contact_form: true, comment_form: true }, '<p>Vos échanges</p>', 'blog')
  await addPage(ctx.db, { slug: 'lecture', scope: 'private', space_id: alpha, position: 2 })
  await addPage(ctx.db, { slug: 'fiche', scope: 'private', space_id: alpha, position: 3, update_form: true })
  await addPage(ctx.db, { slug: 'article', scope: 'private', space_id: alpha, position: 4 }, '<p>Article</p>', 'blog')
  await addPage(ctx.db, { slug: 'ailleurs', scope: 'private', space_id: beta, contact_form: true, comment_form: true }, '<p>Bêta</p>', 'blog')
})
afterAll(() => ctx.close())

let next = 0
/** Each test has its own client: none depends on what another one has changed. */
async function member(token = 'jeton-alpha') {
  const email = `client${++next}@site.test`
  const { id } = (await ctx.db.one('INSERT INTO members (space_id, email, password_hash, validated) SELECT id, $2, $3, true FROM spaces WHERE token = $1 RETURNING id', [token, email, hash]))!
  const enter = async (password = PASSWORD) => { const c = ctx.visitor(); const { statusCode } = await c.loginMember(token, email, password); return { c, statusCode } }
  return { id: id as number, email, enter, client: (await enter()).c }
}
const isOpen = async (c: Client) => (await c.get('/espace/mes-informations')).statusCode === 200

describe('accueil de l’espace', () => {
  it('accueille aussi un espace sans page', async () => {
    const { client } = await member('jeton-vide')
    const res = await client.get('/espace/accueil')
    expect([res.statusCode, res.body.includes('Aucune page n&#39;est encore publiée')]).toEqual([200, true])
  })
  it('évite la page de connexion à une personne déjà connectée', async () => {
    const { client } = await member()
    expect((await client.get('/espace?myspace=jeton-alpha')).headers.location).toBe('/espace/accueil')
  })
  it('conduit une page « Mes informations » vers le formulaire', async () => {
    const { client } = await member()
    expect((await client.get('/espace/page/fiche')).headers.location).toBe('/espace/mes-informations')
  })
})

describe('fin de session', () => {
  it('rend le cookie inutilisable après déconnexion, qui exige le jeton', async () => {
    const { client } = await member()
    const copy = ctx.visitor()
    copy.cookie = client.cookie
    expect((await client.post('/espace/deconnexion', {}, { csrf: null })).statusCode).toBe(403)
    expect(await isOpen(client)).toBe(true)
    const out = await client.post('/espace/deconnexion')
    expect([out.statusCode, out.headers.location]).toEqual([303, '/'])
    expect(await isOpen(copy)).toBe(false)
  })
  it('explique une session perdue pendant l’envoi d’un formulaire', async () => {
    const { client, id } = await member()
    await ctx.db.run('DELETE FROM sessions WHERE member_id = $1', [id])
    const res = await client.post('/espace/mes-informations', { first_name: 'Ana' })
    expect(res.statusCode).toBe(401)
    expect(res.body).toContain('Votre session a expiré')
  })
  it('suit aussitôt la décision d’un administrateur', async () => {
    const admin = await ctx.admin()
    const change = async (id: number, over: object) => (await admin.api('PUT', `/members/${id}`, { ...(await admin.api('GET', `/members/${id}`)).json().values, ...over })).statusCode
    const suspended = await member()
    expect([await change(suspended.id, { validated: false }), await isOpen(suspended.client), (await suspended.enter()).statusCode]).toEqual([200, false, 401])
    // Validated again later, the account does not find its old sessions open.
    expect([await change(suspended.id, { validated: true }), await isOpen(suspended.client)]).toEqual([200, false])
    const renewed = await member()
    expect([await change(renewed.id, { password: 'phrase choisie par le gestionnaire' }), await isOpen(renewed.client)]).toEqual([200, false])
    const kept = await member()
    expect([await change(kept.id, { company: 'Domaine' }), await isOpen(kept.client)]).toEqual([200, true])
  })
})

it('relit les droits à chaque demande, même si la base est modifiée directement', async () => {
  const { client, id } = await member()
  await ctx.db.run('UPDATE members SET validated = false WHERE id = $1', [id])
  expect(await isOpen(client)).toBe(false)
})

describe('mot de passe', () => {
  const NEXT = 'une phrase toute neuve'
  const change = (c: Client, over = {}) => c.post('/espace/mes-informations', { website: '', current: PASSWORD, password: NEXT, confirm: NEXT, ...over })

  it('se change, ferme les autres sessions et garde celle-ci', async () => {
    const { client, enter } = await member()
    const other = (await enter()).c
    const res = await change(client)
    expect([res.statusCode, res.headers.location]).toEqual([303, '/espace/mes-informations'])
    expect([await isOpen(client), await isOpen(other)]).toEqual([true, false])
    expect([(await enter()).statusCode, (await enter(NEXT)).statusCode]).toEqual([401, 303])
  })
  it('annonce la réussite une seule fois', async () => {
    const { client } = await member()
    await change(client)
    const text = 'Vos informations sont enregistrées'
    expect((await client.get('/espace/mes-informations')).body).toContain(text)
    expect((await client.get('/espace/mes-informations')).body).not.toContain(text)
  })
  it.each([
    ['sans l’ancien', { current: '' }, 'Le mot de passe actuel est incorrect'],
    ['mal confirmé', { confirm: 'autre' }, 'Les mots de passe saisis sont différents'],
    ['trop court', { password: 'court', confirm: 'court' }, '12'],
  ])('%s : rien n’est modifié, pas même les autres champs', async (_name, over, message) => {
    const { client, id, enter } = await member()
    const res = await change(client, { first_name: 'Modifié', ...over })
    expect(res.statusCode).toBe(422)
    expect(res.body).toContain(message)
    expect(res.body).toContain('value="Modifié"')
    expect(res.body).not.toContain(NEXT)
    expect((await ctx.db.one('SELECT first_name FROM members WHERE id = $1', [id]))!.first_name).toBe('')
    expect((await enter()).statusCode).toBe(303)
  })
  it('ne crée aucune erreur visible si l’e-mail de réinitialisation ne part pas', async () => {
    const { email } = await member()
    const failing = vi.spyOn(ctx.mails, 'push').mockImplementation(() => { throw new Error('SMTP en panne') })
    const v = ctx.visitor()
    await v.get('/espace/mot-de-passe-oublie?myspace=jeton-alpha')
    const res = await v.post('/espace/mot-de-passe-oublie', { myspace: 'jeton-alpha', email })
    await expect.poll(() => failing.mock.calls.length).toBe(1)
    failing.mockRestore()
    expect([res.statusCode, (await v.get('/espace')).statusCode]).toEqual([200, 200])
    expect(res.body).not.toContain('SMTP')
  })
  it('garde seulement le dernier lien demandé', async () => {
    const { email } = await member()
    const v = ctx.visitor()
    await v.get('/espace/mot-de-passe-oublie?myspace=jeton-alpha')
    const before = ctx.mails.length
    for (let i = 1; i <= 2; i++) {
      await v.post('/espace/mot-de-passe-oublie', { myspace: 'jeton-alpha', email })
      await expect.poll(() => ctx.mails.length).toBe(before + i)
    }
    const use = async (text: string) => (await v.post('/espace/nouveau-mot-de-passe', { token: /token=(\S+)/.exec(text)![1]!, password: NEXT, confirm: NEXT })).statusCode
    expect([await use(ctx.mails.at(-2)!.text), await use(ctx.mails.at(-1)!.text)]).toEqual([422, 200])
  })
})

describe('inscription', () => {
  it('montre toutes les erreurs, garde la saisie mais jamais le mot de passe', async () => {
    const v = ctx.visitor()
    await v.get('/espace/inscription?myspace=jeton-alpha')
    const res = await v.post('/espace/inscription', { myspace: 'jeton-alpha', email: 'pas-une-adresse', password: 'motdepassevisible', confirm: 'autre', first_name: '<b>Zoé</b>', website: 'javascript:x' })
    expect(res.statusCode).toBe(422)
    expect(res.body).toContain('pas-une-adresse')
    expect(res.body).toContain('&lt;b&gt;Zoé')
    expect(res.body).not.toMatch(/motdepassevisible|<b>Zoé/)
    expect(res.body.match(/is-invalid/g)!.length).toBe(3)
    expect(await ctx.db.one("SELECT 1 FROM members WHERE first_name LIKE '%Zoé%'")).toBeUndefined()
  })
})

it('ne crée aucun compte sans un lien d’inscription valable', async () => {
  const v = ctx.visitor()
  expect((await v.get('/espace/inscription?myspace=inconnu')).statusCode).toBe(404)
  await v.get('/espace/inscription?myspace=jeton-alpha')
  expect((await v.post('/espace/inscription', { myspace: 'inconnu', email: 'zoe@site.test', password: PASSWORD, confirm: PASSWORD, website: '' })).statusCode).toBe(404)
  expect(await ctx.db.one("SELECT 1 FROM members WHERE email = 'zoe@site.test'")).toBeUndefined()
})

describe('formulaires des pages privées', () => {
  const send = async (c: Client, slug: string, kind: string, over = {}, options = {}) => {
    const form_token = /name="form_token" value="([^"]+)"/.exec((await c.get('/espace/page/echanges')).body)![1]!
    return c.post(`/espace/page/${slug}/${kind}`, { form_token, name: 'Ana', email: 'ana@site.test', body: 'Bonjour', ...over }, options)
  }
  const rows = async (table: string) => (await ctx.db.one(`SELECT count(*)::int AS n FROM ${table}`))!.n as number

  it('enregistrent un message et le confirment', async () => {
    const { client } = await member()
    const res = await send(client, 'echanges', 'contact', { body: 'Question privée' })
    expect([res.statusCode, res.headers.location]).toEqual([303, '/espace/page/echanges?envoye=contact#formulaire'])
    expect((await client.get('/espace/page/echanges?envoye=contact')).body).toContain('id="formulaire"')
    expect(await ctx.db.one("SELECT name FROM messages WHERE body = 'Question privée'")).toEqual({ name: 'Ana' })
    expect(ctx.mails.at(-1)!.text).toContain('Question privée')
  })
  it('enregistrent un commentaire, visible seulement après modération et dans son espace', async () => {
    const { client } = await member()
    expect((await send(client, 'echanges', 'commentaire', { body: 'Avis réservé' })).statusCode).toBe(303)
    const page = async () => (await client.get('/espace/page/echanges')).body
    const api = async (c: Client) => { const r = await c.get('/api/space/pages/echanges/comments'); return [r.statusCode, r.body.includes('Avis réservé')] }
    expect([(await page()).includes('Avis réservé'), await api(client)]).toEqual([false, [200, false]])
    await ctx.db.run("UPDATE comments SET status = 'visible'")
    expect([(await page()).includes('Avis réservé'), await api(client)]).toEqual([true, [200, true]])
    expect(await api((await member('jeton-beta')).client)).toEqual([404, false])
    expect(await api(ctx.visitor())).toEqual([401, false])
  })
  it('sont fermés sur une page qui ne les propose pas, et absents d’un autre espace', async () => {
    const { client } = await member()
    const before = [await rows('messages'), await rows('comments')]
    expect((await send(client, 'lecture', 'contact')).statusCode).toBe(422)
    expect((await send(client, 'lecture', 'commentaire')).statusCode).toBe(422)
    expect((await send(client, 'article', 'commentaire')).statusCode).toBe(422)
    expect((await send(client, 'ailleurs', 'contact')).statusCode).toBe(404)
    expect((await send(client, 'echanges', 'contact', {}, { csrf: null })).statusCode).toBe(403)
    expect([await rows('messages'), await rows('comments')]).toEqual(before)
  })
  it('montrent l’erreur sans perdre la saisie', async () => {
    const { client } = await member()
    const res = await send(client, 'echanges', 'contact', { email: 'faux', body: 'Texte à garder' })
    expect(res.statusCode).toBe(422)
    for (const text of ['Adresse e-mail incorrecte', 'Texte à garder', 'Vos échanges']) expect(res.body).toContain(text)
  })
})
