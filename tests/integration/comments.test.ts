import { afterAll, beforeAll, expect, it } from 'vitest'
import { publishPages } from '../../src/domain/publishing.ts'
import { hashPassword } from '../../src/security/password.ts'
import { PASSWORD, add, addPage, start, type Ctx } from './helpers.ts'

let ctx: Ctx
beforeAll(async () => { ctx = await start() })
afterAll(() => ctx.close())
const comment = (page: { id: number; content: number }, body: string, row = {}) =>
  add(ctx.db, 'comments', { page_id: page.id, content_id: page.content, name: 'Léa', email: 'lea@prive.test', body, status: 'visible', ...row })

it('donne les commentaires publiés, dans l’ordre, sans e-mail ni état', async () => {
  const page = await addPage(ctx.db, { slug: 'journal', comment_form: true }, '<p>Article</p>', 'blog')
  const second = await comment(page, 'Deuxième', { created_at: '2026-02-02T10:00:00Z', company: 'Cave' })
  const first = await comment(page, 'Premier <b>', { created_at: '2026-01-01T10:00:00Z' })
  await comment(page, 'À modérer', { status: 'pending' })
  await comment(page, 'Masqué', { status: 'hidden' })
  const res = await ctx.visitor().get('/api/pages/journal/comments')
  expect(res.statusCode).toBe(200)
  expect(res.headers['set-cookie']).toBeUndefined()
  expect(res.json()).toEqual({ data: [
    { id: first, article_id: page.content, name: 'Léa', company: '', body: 'Premier <b>', created_at: '2026-01-01T10:00:00.000Z' },
    { id: second, article_id: page.content, name: 'Léa', company: 'Cave', body: 'Deuxième', created_at: '2026-02-02T10:00:00.000Z' },
  ] })
})

it('suit ce que montre la page', async () => {
  const page = await addPage(ctx.db, { slug: 'deux', comment_form: true }, '<p>Visible</p>', 'blog')
  const hidden = await add(ctx.db, 'contents', { section_id: page.section, type: 'blog', title: 'Caché', position: -1 })
  await publishPages(ctx.db, [page.id], 'test')
  await comment(page, 'Sous l’article visible')
  await comment({ ...page, content: hidden }, 'Sous l’article masqué')
  const read = async () => { const r = await ctx.visitor().get('/api/pages/deux/comments'); return r.json().data.map((c: { body: string }) => c.body) }
  expect(await read()).toEqual(['Sous l’article visible'])
  expect((await ctx.visitor().get('/deux')).body).not.toContain('Sous l’article masqué')
  // Comments closed: the page no longer shows any.
  await ctx.db.run('UPDATE pages SET comment_form = false WHERE id = $1', [page.id])
  await publishPages(ctx.db, [page.id], 'test')
  expect(await read()).toEqual([])
})

it('ne révèle rien d’une page absente, masquée, non publiée ou privée', async () => {
  const space = await add(ctx.db, 'spaces', { name: 'Alpha', token: 'jeton-alpha' })
  const other = await add(ctx.db, 'spaces', { name: 'Bêta', token: 'jeton-beta' })
  await addPage(ctx.db, { slug: 'masquee', comment_form: true, position: -1 }, '', 'blog')
  await addPage(ctx.db, { slug: 'preparee', comment_form: true, published: false }, '', 'blog')
  const page = await addPage(ctx.db, { slug: 'interne', comment_form: true, scope: 'private', space_id: space }, '', 'blog')
  await comment(page, 'Entre clients')
  await addPage(ctx.db, { slug: 'ailleurs', comment_form: true, scope: 'private', space_id: other }, '', 'blog')
  for (const slug of ['absente', 'masquee', 'preparee', 'interne']) expect([slug, (await ctx.visitor().get(`/api/pages/${slug}/comments`)).statusCode]).toEqual([slug, 404])
  expect((await ctx.visitor().get('/api/space/pages/interne/comments')).statusCode).toBe(401)
  await add(ctx.db, 'members', { space_id: space, email: 'ana@site.test', password_hash: await hashPassword(PASSWORD), validated: true })
  const ana = ctx.visitor()
  await ana.loginMember('jeton-alpha', 'ana@site.test')
  expect((await ana.get('/api/space/pages/interne/comments')).json().data).toMatchObject([{ body: 'Entre clients' }])
  expect((await ana.get('/api/space/pages/ailleurs/comments')).statusCode).toBe(404)
})
