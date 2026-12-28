import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AiError, type SuggestInput } from '../../src/ai/assistant.ts'
import { addPage, start, type Client, type Ctx } from './helpers.ts'

const asked: SuggestInput[] = []
let failure: AiError | undefined
const assistant = { async suggest(input: SuggestInput) {
  asked.push(input)
  if (failure) throw failure
  return { title: 'Cave <b>ouverte</b>', description: 'd '.repeat(400), summary: 'S', faq: [{ question: 'Q ?', answer: 'R' }, { question: '', answer: 'x' }], og_title: '', og_description: '', advice: ['Ajoutez un tarif'] }
} }
let ctx: Ctx
let admin: Client
let user: Client
let url = ''
beforeAll(async () => {
  ctx = await start({}, { assistant, env: { AI_MONTHLY_LIMIT: '3' } })
  ;[admin, user] = [await ctx.admin(), await ctx.user()]
  url = `/seo/pages/${(await addPage(ctx.db, { slug: 'cave', title: 'Cave' }, '<p>Visite de la cave</p>')).id}`
  await ctx.db.run("INSERT INTO messages (name, body) VALUES ('Léa', 'message confidentiel')")
})
afterAll(() => ctx.close())
const enable = async (c: Client, ai_enabled: boolean) => c.api('PUT', '/seo/settings', { ...(await c.api('GET', '/seo/settings')).json().values, ai_enabled })

describe('aide par IA', () => {
  it('est désactivée par défaut', async () => {
    expect((await user.api('GET', url)).json().ai).toBe(false)
    const res = await user.api('POST', `${url}/suggestions`)
    expect([res.statusCode, res.json().error.code]).toEqual([404, 'ai.disabled'])
    expect(asked).toHaveLength(0)
  })
  it('n’est activée que par un administrateur', async () => {
    expect((await enable(user, true)).statusCode).toBe(200)
    expect((await user.api('GET', url)).json().ai).toBe(false)
    await enable(admin, true)
    expect((await user.api('GET', url)).json().ai).toBe(true)
    await enable(user, false)
    expect((await user.api('GET', url)).json().ai).toBe(true)
  })
  it('propose sans rien enregistrer et n’envoie que le texte de la page', async () => {
    const res = await user.api('POST', `${url}/suggestions`)
    expect(res.statusCode).toBe(200)
    const { suggestion } = res.json()
    expect(suggestion).toMatchObject({ title: 'Cave ouverte', faq: [{ question: 'Q ?', answer: 'R' }], advice: ['Ajoutez un tarif'] })
    expect(suggestion.description.length).toBeLessThanOrEqual(500)
    expect(await ctx.db.one('SELECT 1 FROM page_seo')).toBeUndefined()
    expect(asked[0]).toMatchObject({ lang: 'fr', editorLang: 'en', pageTitle: 'Cave' })
    expect(asked[0]!.text).toContain('Visite de la cave')
    expect(JSON.stringify(asked[0])).not.toMatch(/confidentiel|redac|chef/)
  })
  it('explique une panne sans la détailler', async () => {
    failure = new AiError('busy', new Error('détail interne'))
    const res = await user.api('POST', `${url}/suggestions`)
    failure = undefined
    expect([res.statusCode, res.json()]).toEqual([502, { error: { code: 'ai.busy' } }])
  })
  it('respecte le plafond mensuel, même pour des demandes simultanées', async () => {
    const codes = (await Promise.all([1, 2, 3].map(() => admin.api('POST', `${url}/suggestions`)))).map((r) => r.statusCode).sort()
    expect(codes).toEqual([200, 429, 429])
    expect((await admin.api('GET', '/seo/settings')).json().ai).toEqual({ available: true, limit: 3, used: 3 })
  })
})
