import { afterAll, beforeAll, expect, it } from 'vitest'
import { publishPages, unpublishPage } from '../../src/domain/publishing.ts'
import { add, addPage, start, type Client, type Ctx } from './helpers.ts'

let ctx: Ctx
let user: Client
beforeAll(async () => { ctx = await start(); user = await ctx.user() })
afterAll(() => ctx.close())
const see = async (url: string) => (await ctx.visitor().get(url)).body

it('part d’une copie complète de l’original, sans sa place', async () => {
  const { section, content } = await addPage(ctx.db, { slug: 'copie' }, '<p>Texte</p>', 'blog')
  await ctx.db.run("UPDATE contents SET title = 'T', subtitle = 'S', image = '/a.jpg', image2 = '/b.jpg', author = 'A', themes = 'x', text1 = '1', text2 = '2', text3 = '3', gps = $1, position = 7 WHERE id = $2", [JSON.stringify([{ latitude: 45, longitude: 4, description: 'Ici' }]), content])
  const form = (await user.api('GET', `/contents/new?type=link&source_id=${content}`)).json()
  expect(form.values).toMatchObject({ type: 'link', source_id: content, title: 'T', subtitle: 'S', html: '<p>Texte</p>', image: '/a.jpg', image2: '/b.jpg', author: 'A', themes: 'x', text1: '1', text2: '2', text3: '3', gps: '45 ; 4 ; Ici' })
  expect(form.values.section_id).not.toBe(section)
  expect(form.values.position).not.toBe(7)
  expect(form.sourceUrl).toBe(`/copie#contenu-${content}`)
  for (const id of ['999999', 'x', '99999999999']) {
    const res = await user.api('GET', `/contents/new?type=link&source_id=${id}`)
    expect([res.statusCode, res.json().values.title]).toEqual([200, ''])
  }
})

it('mène à l’original seulement si le visiteur peut le voir, et reste indépendant de lui', async () => {
  const space = await add(ctx.db, 'spaces', { name: 'E', token: 'jeton' })
  const [blog, secret, home] = [await addPage(ctx.db, { slug: 'journal', title: 'Journal' }, '<p>Long</p>', 'blog'), await addPage(ctx.db, { slug: 'reserve', scope: 'private', space_id: space }), await addPage(ctx.db, { slug: 'vitrine' })]
  const link = async (values: object) => {
    const res = await user.api('POST', '/contents', { type: 'link', section_id: home.section, position: 3, html: '<p>Court</p>', gps: '', ...values })
    expect(res.statusCode).toBe(200)
    return res.json().id as number
  }
  const titled = await link({ source_id: blog.content, title: 'À lire <b>' })
  await link({ source_id: blog.content, title: '' })
  await link({ source_id: secret.content, title: 'Privé' })
  await publishPages(ctx.db, [home.id], '')
  let body = await see('/vitrine')
  expect(body).toContain(`<a href="/journal#contenu-${blog.content}">À lire &lt;b&gt;</a>`)
  expect(body).toContain('Voir la page « Journal »')
  expect(body).toContain('<h3>Privé</h3>')
  expect(body).not.toContain('reserve')
  expect(await see('/journal')).toContain(`id="contenu-${blog.content}"`)
  expect((await ctx.visitor().get('/api/pages/vitrine')).body).not.toContain('shortcut')

  await unpublishPage(ctx.db, blog.id)
  body = await see('/vitrine')
  expect(body).toContain('<h3>À lire &lt;b&gt;</h3>')
  expect(body).not.toContain('/journal#')

  // Original deleted: the copy is still displayed and editable.
  await user.api('DELETE', `/contents/${blog.content}`)
  const { values } = (await user.api('GET', `/contents/${titled}`)).json()
  expect((await user.api('PUT', `/contents/${titled}`, { ...values, title: 'Seul' })).statusCode).toBe(200)
  await publishPages(ctx.db, [home.id], '')
  expect(await see('/vitrine')).toContain('<h3>Seul</h3>')
  expect((await user.api('POST', '/contents', { type: 'link', section_id: home.section, position: 3, title: 'x', html: '', gps: '' })).json().errors).toEqual({ source_id: { code: 'required' } })
})
