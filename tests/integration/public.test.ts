import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let c: Client
beforeAll(async () => {
  ctx = await start()
  c = await ctx.admin()
  const space = await add(ctx.db, 'spaces', { name: 'E', token: 'jeton-espace' })
  await addPage(ctx.db, { slug: 'accueil', contact_form: true, comment_form: true, title: 'Accueil' }, '<p>Notre domaine produit du vin</p>', 'blog')
  await addPage(ctx.db, { slug: 'secret', scope: 'private', space_id: space }, '<p>Tarif confidentiel</p>')
  await addPage(ctx.db, { slug: 'brouillon', published: false }, '<p>Tarif provisoire</p>')
  await addPage(ctx.db, { slug: 'cachee', position: -1 }, '<p>Tarif masqué</p>')
})
afterAll(() => ctx.close())
const token = (html: string) => /name="form_token" value="([^"]+)"/.exec(html)![1]!

describe('confidentialité', () => {
  it('ne montre ni page privée, ni brouillon, ni page masquée', async () => {
    const v = ctx.visitor()
    for (const s of ['secret', 'brouillon', 'cachee']) {
      expect((await v.get(`/${s}`)).statusCode).toBe(404)
      expect((await v.get(`/api/pages/${s}`)).statusCode).toBe(404)
    }
    for (const u of ['/', '/search?q=tarif', '/sitemap.xml', '/llms.txt', '/api/pages']) expect((await v.get(u)).body).not.toMatch(/secret|brouillon|cachee|confidentiel|provisoire|masqué/)
    expect((await v.send({ method: 'POST', url: '/api/search', payload: { search: 'tarif' } })).json()).toEqual({ results: [] })
    for (const u of ['/api/space/pages', '/api/space/pages/secret']) expect((await v.get(u)).statusCode).toBe(401)
    expect((await v.send({ method: 'POST', url: '/api/space/search', payload: { search: 'tarif' } })).statusCode).toBe(401)
  })
  it('annonce au visiteur une page absente', async () => {
    expect((await ctx.visitor().get('/inconnue')).body).toContain('<h1 class="h3">This page does not exist</h1>')
  })
  it('ne pose aucun cookie sur le site public', async () => {
    for (const u of ['/', '/accueil', '/search?q=vin', '/robots.txt']) expect((await ctx.visitor().get(u)).headers['set-cookie']).toBeUndefined()
  })
  it('laisse le back-office prévisualiser un brouillon, non indexable', async () => {
    const { id } = (await ctx.db.one("SELECT id FROM pages WHERE slug = 'brouillon'"))!
    const { body } = await c.get(`/admin/seo/preview/${id}`)
    expect(body).toContain('Tarif provisoire')
    expect(body).toContain('content="noindex, nofollow"')
  })
  it("ne révèle rien d'une erreur interne", async () => {
    const res = await ctx.visitor().get('/%E0%A4%A')
    expect(res.statusCode).toBe(400)
    expect(res.body).not.toMatch(/node_modules|at \w+ \(/)
  })
})

describe('recherche et API', () => {
  it('trouve un contenu public', async () => {
    expect((await ctx.visitor().get('/search?q=vins')).body).toContain('Notre domaine produit du vin')
    expect((await ctx.visitor().send({ method: 'POST', url: '/api/search', payload: { search: 'vin' } })).json().results).toHaveLength(1)
    expect((await ctx.visitor().get('/api/pages/accueil')).json().data.sections[0].contents[0].html).toContain('domaine')
  })
  it('échappe la recherche affichée', async () => expect((await ctx.visitor().get('/search?q=%22%3E%3Cscript%3Ealert(1)%3C/script%3E')).body).not.toContain('<script>alert'))
})

describe('formulaires', () => {
  const send = async (kind: string, data = {}) => {
    const v = ctx.visitor()
    const form_token = token((await v.get('/accueil')).body)
    return v.post(`/accueil/${kind}`, { form_token, name: 'Léa', email: 'lea@site.test', body: 'Bonjour <b>vous</b>', ...data })
  }
  it('enregistre un message et prévient l’équipe', async () => {
    const res = await send('contact')
    expect(res.headers.location).toBe('/accueil?sent=contact#form')
    expect(await ctx.db.one('SELECT name, body, kind FROM messages')).toEqual({ name: 'Léa', body: 'Bonjour <b>vous</b>', kind: 'contact' })
    expect(ctx.mails.at(-1)).toMatchObject({ to: 'equipe@site.test', replyTo: 'lea@site.test' })
  })
  it('garde la saisie en cas d’erreur', async () => {
    const res = await send('contact', { email: 'faux', name: '"><script>x</script>' })
    expect(res.statusCode).toBe(422)
    expect(res.body).toContain('Invalid e-mail address')
    expect(res.body).not.toContain('<script>x')
  })
  it('écarte robots et jetons invalides', async () => {
    const count = async () => (await ctx.db.one('SELECT count(*)::int AS n FROM messages'))!.n
    const before = await count()
    expect((await send('contact', { website: 'http://spam' })).statusCode).toBe(303)
    expect((await send('contact', { form_token: '1.faux' })).statusCode).toBe(422)
    expect((await send('contact', { email: 'a@b.fr\r\nBcc: x@y.fr' })).statusCode).toBe(422)
    expect(await count()).toBe(before)
  })
  it('publie un commentaire seulement après modération', async () => {
    await send('comment', { body: 'Très bon <img src=x onerror=1>' })
    expect((await ctx.visitor().get('/accueil')).body).not.toContain('Très bon')
    const k = (await ctx.db.one('SELECT * FROM comments'))!
    expect((await c.api('PUT', `/comments/${k.id}`, { ...k, status: 'visible' })).statusCode).toBe(200)
    const { body } = await ctx.visitor().get('/accueil')
    expect(body).toContain('Très bon &lt;img')
  })
  it('limite le nombre d’envois', async () => {
    let status = 0
    for (let i = 0; i < 12; i++) status = (await send('contact', { website: 'x' })).statusCode
    expect(status).toBe(429)
  })
})

describe('SEO et GEO', () => {
  const page = async () => (await ctx.db.one("SELECT id FROM pages WHERE slug = 'accueil'"))!.id as number
  it('un simple utilisateur améliore les notes et les balises', async () => {
    const u = await ctx.user()
    const url = `/seo/pages/${await page()}`
    const before = (await u.api('GET', url)).json()
    expect(before.ai).toBe(false)
    const res = await u.api('PUT', url, { ...before.values,
      title: 'Domaine viticole familial en Beaujolais', description: 'Découvrez nos vins rouges et blancs, élevés au domaine, et réservez une visite de la cave toute l’année.', summary: 'Le domaine produit des vins rouges et blancs en Beaujolais. La visite de la cave est gratuite et dure 45 minutes.',
      faq: [{ question: 'Peut-on visiter ?', answer: 'Oui </script><script>alert(1)</script>' }, { question: 'Quels vins ?', answer: 'Rouges' }, { question: '', answer: '' }], sources: [{ title: '', url: 'https://www.inao.gouv.fr/' }, { title: '', url: '' }],
      author: 'Zoé', og_image: '/filesbank/a.jpg', metas: 'theme-color = #fff' })
    expect(res.statusCode).toBe(200)
    const after = (await u.api('GET', url)).json()
    expect(after.result.seo).toBeGreaterThan(before.result.seo)
    expect(after.result.geo).toBeGreaterThan(before.result.geo)
    expect(after.values.faq).toHaveLength(2)
    expect(after.values.sources).toEqual([{ title: 'https://www.inao.gouv.fr/', url: 'https://www.inao.gouv.fr/' }])
    expect((await u.api('GET', '/seo')).json().rows).toContainEqual(expect.objectContaining({ title: 'Accueil', seo: after.result.seo, geo: after.result.geo }))
    expect((await ctx.visitor().get('/')).body).not.toContain('Domaine viticole familial')
    await c.api('PUT', `/publishing/${await page()}`, {})
    const { body } = await ctx.visitor().get('/')
    expect(body).toContain('<title>Domaine viticole familial en Beaujolais</title>')
    expect(body).toContain('Peut-on visiter ?')
    expect(body).not.toContain('<script>alert')
    expect(body).toContain('property="og:image" content="http://localhost:3000/filesbank/a.jpg"')
    expect(body).toContain('<meta name="theme-color" content="#fff">')
    const ld = JSON.parse(/ld\+json">(.*?)<\/script>/s.exec(body)![1]!)
    expect(ld['@graph'].at(-1).mainEntity).toHaveLength(2)
    expect((await ctx.visitor().get('/llms.txt')).body).toContain('Le domaine produit')
  })
  it('refuse des valeurs dangereuses, champ par champ', async () => {
    const url = `/seo/pages/${await page()}`
    const res = await c.api('PUT', url, { canonical_url: 'javascript:alert(1)', schema_type: 'Pirate', sources: [{ title: 'a', url: 'javascript:x' }], faq: [{ question: 'Seule ?', answer: '' }], metas: 'x" onload = 1', title: 'x'.repeat(201) })
    expect(res.statusCode).toBe(422)
    expect(res.json().errors).toEqual({ canonical_url: { code: 'urlOrPath' }, schema_type: { code: 'choice' }, sources: { code: 'sources' }, faq: { code: 'faq' }, metas: { code: 'metas' }, title: { code: 'max', params: { max: 200 } } })
  })
  it('règle les robots IA et l’indexation', async () => {
    const { AI_BOTS } = await import('../../src/seo/bots.ts')
    const { values } = (await c.api('GET', '/seo/settings')).json()
    const form = { ...values, site_name: 'Domaine', org_type: 'Winery', org_name: 'Domaine', same_as: 'https://fr.wikipedia.org/wiki/Vin', llms_enabled: true, allowed_bots: AI_BOTS.map((b) => b.agent).filter((a) => a !== 'GPTBot') }
    expect((await c.api('PUT', '/seo/settings', { ...form, indexable: true })).statusCode).toBe(200)
    expect((await ctx.visitor().get('/robots.txt')).body).toMatch(/^User-agent: GPTBot\nDisallow: \/\n\nUser-agent: \*\nAllow/)
    await c.api('PUT', '/seo/settings', { ...form, indexable: false })
    expect((await ctx.visitor().get('/robots.txt')).body).toBe('User-agent: *\nDisallow: /\n')
    expect((await ctx.visitor().get('/')).body).toContain('content="noindex, nofollow"')
    expect((await ctx.visitor().get('/llms.txt')).statusCode).toBe(404)
    expect((await c.api('PUT', '/seo/settings', { ...form, same_as: 'javascript:x', lang: 'français' })).json().errors).toEqual({ same_as: { code: 'https' }, lang: { code: 'lang' } })
  })
})

it('limite les requêtes de chaque adresse, sauf les fichiers statiques', async () => {
  const strict = await start({ requests: 2 })
  try {
    const status = async (url: string, remoteAddress = '192.0.2.1') => (await strict.app.inject({ url, remoteAddress })).statusCode
    for (let i = 0; i < 3; i++) expect(await status('/assets/site.css')).toBe(200)
    expect([await status('/robots.txt'), await status('/robots.txt'), await status('/robots.txt')]).toEqual([200, 200, 429])
    expect(await status('/robots.txt', '192.0.2.2')).toBe(200)
  } finally { await strict.close() }
})
