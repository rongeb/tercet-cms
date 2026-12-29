import { access } from 'node:fs/promises'
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Type } from 'typebox'
import { AiError, type SuggestInput } from '../../ai/assistant.ts'
import { HttpError, audit, notFound } from '../../app.ts'
import type { Row } from '../../db.ts'
import { draftPage, draftPublicPages, isVisible, pageMetas, type Page } from '../../domain/pages.ts'
import { STATE, STATE_JOIN, lockDraft } from '../../domain/publishing.ts'
import { pageView } from '../../domain/render.ts'
import { msg } from '../../messages.ts'
import { toText } from '../../security/html.ts'
import { UploadError, filesDir, safePath } from '../../security/uploads.ts'
import { auditPage } from '../../seo/audit.ts'
import { AI_BOTS } from '../../seo/bots.ts'
import { ORG_TYPES, PAGE_TYPES, loadSettings, type PageSeo } from '../../seo/model.ts'
import { checkAll, collapsed, oneOf, rule, standard, text, trimmed, urlOrPath, type Problem } from '../../validation.ts'
import { idOf, invalid } from '../common.ts'
import { IdParams } from '../schemas.ts'

const clean = (v: string) => v.replace(/\s+/g, ' ').trim()
const flag = rule(Type.Boolean(), { clean: (v) => v ?? false })
const lines = (raw: unknown) => (typeof raw === 'string' ? raw.split('\n').map((l) => l.trim()).filter(Boolean) : raw ?? [])
const isHttp = (v: string) => /^https?:\/\/[^\s"'<>\\]+$/.test(v)
/** Cleans the texts of a list and removes the lines that are entirely empty. */
const rows = (...names: string[]) => (raw: unknown) => (!Array.isArray(raw) ? raw ?? [] : raw
  .map((row: Row | null) => Object.fromEntries(names.map((n) => [n, collapsed(row?.[n])])) as Row).filter((row) => names.some((n) => row[n])))
const either = (code: string) => (p: Problem) => (p.keyword === 'test' ? msg(code) : standard(p))

const Faq = Type.Array(Type.Object({ question: Type.String({ maxLength: 300 }), answer: Type.String({ maxLength: 2000 }) }), { maxItems: 30 })
const Sources = Type.Array(Type.Object({ title: Type.String({ maxLength: 300 }), url: Type.String() }), { maxItems: 30 })
const pageForm = {
  title: text(200), description: text(500), canonical_url: urlOrPath, noindex: flag, og_title: text(200), og_description: text(500), og_image: urlOrPath,
  schema_type: rule(oneOf(PAGE_TYPES), { error: msg('choice') }), author: text(200), summary: text(1000), in_llms: flag,
  faq: rule(Faq, { clean: rows('question', 'answer'), test: (list) => list.every((f) => f.question && f.answer), error: either('faq') }),
  sources: rule(Sources, { clean: rows('title', 'url'), then: (list) => list.map((s) => ({ url: s.url, title: s.title || s.url })), test: (list) => list.every((s) => s.url.length <= 512 && isHttp(s.url)), error: either('sources') }),
  metas: rule(Type.String({ maxLength: 10_000 }), {
    clean: (v) => v ?? '',
    then: (v) => (lines(v) as string[]).map((l) => ({ name: l.split('=')[0]!.trim().slice(0, 256), value: l.split('=').slice(1).join('=').trim().slice(0, 512) })),
    test: (list) => list.every((m) => /^[\w:.-]+$/.test(m.name) && m.value !== ''), error: either('metas'),
  }),
}
const settingsForm = {
  site_name: text(200, 1), site_description: text(500), lang: rule(Type.String({ pattern: '^[a-z]{2}(-[A-Z]{2})?$' }), { clean: trimmed, error: msg('lang') }),
  org_type: rule(oneOf(ORG_TYPES), { error: msg('choice') }), org_name: text(200), org_logo: urlOrPath, org_phone: text(50), org_email: text(254), org_address: text(300),
  same_as: rule(Type.Array(Type.String({ maxLength: 512 }), { maxItems: 20 }), { clean: lines, test: (list) => list.every(isHttp), error: either('https') }),
  default_og_image: urlOrPath, indexable: flag, llms_enabled: flag, ai_enabled: flag, allowed_bots: rule(Type.Array(Type.String()), { clean: (v) => v ?? [] }),
}

// Shape of the two forms; their rules are above.
const Str = Type.Optional(Type.String())
const Bool = Type.Optional(Type.Boolean())
const PageBody = Type.Object({
  ...Object.fromEntries(Object.keys(pageForm).map((k) => [k, Str])), noindex: Bool, in_llms: Bool,
  faq: Type.Optional(Type.Array(Type.Object({ question: Str, answer: Str }))), sources: Type.Optional(Type.Array(Type.Object({ title: Str, url: Str }))),
})
const SettingsBody = Type.Object({
  ...Object.fromEntries(Object.keys(settingsForm).map((k) => [k, Str])), indexable: Bool, llms_enabled: Bool, ai_enabled: Bool, allowed_bots: Type.Optional(Type.Array(Type.String())),
})

const decode = (v: string) => { try { return decodeURIComponent(v) } catch { return v } }

/** A suggestion that is too long is cut at the end of a word: it can still be edited before saving. */
const fit = (value: string, max: number) => {
  const plain = clean(toText(value))
  return plain.length <= max ? plain : plain.slice(0, max).replace(/\s+\S*$/, '')
}

/** SEO / GEO audit and settings, open to administrators and back-office users. */
export async function seoRoutes(instance: FastifyInstance) {
  const app = instance.withTypeProvider<TypeBoxTypeProvider>()
  const { db, config, assistant } = app

  async function missingFiles(html: string): Promise<string[]> {
    const names = new Set([...html.matchAll(/\/filesbank\/([^"'\s)?#<>]+)/g)].map((m) => decode(m[1]!)))
    const checked = await Promise.all([...names].map(async (name) => {
      try { await access(safePath(filesDir(config.STORAGE_DIR), name)); return undefined } catch (error) {
        return error instanceof UploadError || (error as Row).code === 'ENOENT' ? name : undefined
      }
    }))
    return checked.filter((n): n is string => !!n)
  }
  async function analyse(page: Page, titles: { id: number; title: string }[]) {
    const view = await pageView(app, page, 'draft')
    const html = await app.liquid.renderFile(view.template, view.data)
    return { view, result: auditPage({ html, seo: view.seo, settings: view.settings, published: isVisible(page), modified: view.modified,
      otherTitles: titles.filter((t) => t.id !== page.id).map((t) => t.title), missingFiles: await missingFiles(html) }) }
  }
  const allTitles = async (pages: Page[]) => Promise.all(pages.map(async (p) => ({ id: p.id, title: (await pageView(app, p, 'draft')).head.title })))
  const load = async (request: { params: unknown }) => {
    const page = await draftPage(db, idOf(request))
    if (page?.scope !== 'public') throw notFound()
    return page
  }

  const unchanged = async (id: number) => (await db.one(`SELECT ${STATE} FROM pages p ${STATE_JOIN} WHERE p.id = $1`, [id]))?.state === 'live'

  app.get('/', async () => {
    const pages = await draftPublicPages(db)
    const titles = await allTitles(pages)
    const rows = []
    for (const page of pages) {
      const { result } = await analyse(page, titles)
      rows.push({ id: page.id, title: page.title, published: page.published, seo: result.seo, geo: result.geo, todo: result.checks.filter((c) => c.status === 'fail').length })
    }
    const { indexable, llms_enabled } = await loadSettings(db)
    return { rows, indexable, llms: llms_enabled && indexable }
  })

  app.get('/pages/:id', { schema: { params: IdParams } }, async (request) => {
    const page = await load(request)
    const { view, result } = await analyse(page, await allTitles(await draftPublicPages(db)))
    const metas = await pageMetas(db, page.id, 'draft')
    const { title, description, canonical } = view.head
    return {
      page: { id: page.id, title: page.title, slug: page.slug, visible: isVisible(page) && await unchanged(page.id) },
      // Values used when the title or the description is left empty.
      head: { title, description, canonical },
      values: { ...pick(view.seo), metas: metas.map((m) => `${m.name} = ${m.value}`).join('\n') },
      result, pageTypes: PAGE_TYPES, ai: !!assistant && view.settings.ai_enabled,
    }
  })
  app.put('/pages/:id', { config: { draft: true }, schema: { params: IdParams, body: PageBody } }, async (request, reply) => {
    const page = await load(request)
    const parsed = checkAll(pageForm, request.body)
    if (!parsed.ok) return invalid(reply, parsed.errors)
    const { metas, ...seo } = parsed.values
    const values: Row = { ...seo, faq: JSON.stringify(seo.faq), sources: JSON.stringify(seo.sources), updated_at: new Date() }
    const columns = Object.keys(values)
    await db.tx(async (q) => {
      await lockDraft(q, 'edit')
      await q.run(`INSERT INTO page_seo (page_id, ${columns.join(', ')}) VALUES ($1, ${columns.map((_, i) => `$${i + 2}`).join(', ')})
        ON CONFLICT (page_id) DO UPDATE SET ${columns.map((c) => `${c} = excluded.${c}`).join(', ')}`, [page.id, ...Object.values(values)])
      await q.run('DELETE FROM page_metas WHERE page_id = $1', [page.id])
      for (const m of metas) await q.run('INSERT INTO page_metas (page_id, name, value) VALUES ($1, $2, $3)', [page.id, m.name, m.value])
    })
    await audit(request, 'seoUpdated', page.title)
    return { ok: true }
  })

  // --- AI assistance, optional ---
  const usage = async () => (await db.one("SELECT requests FROM ai_usage WHERE month = date_trunc('month', now())::date"))?.requests ?? 0
  app.post('/pages/:id/suggestions', {
    config: { draft: true },
    schema: { params: IdParams },
    preHandler: app.limit({ max: 10, timeWindow: '10 minutes', key: (request) => `ia|${request.user!.id}` }),
  }, async (request) => {
    const settings = await loadSettings(db)
    if (!assistant || !settings.ai_enabled) throw new HttpError(404, msg('ai.disabled'))
    const page = await load(request)
    const { view, result } = await analyse(page, [])
    const { seo } = view
    // Counted before the call, in a single statement: two simultaneous requests cannot exceed the cap.
    const counted = config.AI_MONTHLY_LIMIT > 0 && await db.one(`INSERT INTO ai_usage AS u (month, requests) VALUES (date_trunc('month', now())::date, 1)
      ON CONFLICT (month) DO UPDATE SET requests = u.requests + 1 WHERE u.requests < $1 RETURNING requests`, [config.AI_MONTHLY_LIMIT])
    if (!counted) throw new HttpError(429, msg('ai.quota', { max: config.AI_MONTHLY_LIMIT }))
    const input: SuggestInput = {
      lang: settings.lang, editorLang: request.user!.locale ?? config.ADMIN_LOCALE, siteName: settings.site_name, siteDescription: settings.site_description,
      pageTitle: page.title, url: view.head.canonical,
      text: view.data.sections.flatMap((s) => s.contents.map((c) => toText(`${c.title ? `<p>${c.title}</p>` : ''}${c.html}`))).join('\n').slice(0, 20_000),
      current: { title: seo.title, description: seo.description, summary: seo.summary, faq: seo.faq, og_title: seo.og_title, og_description: seo.og_description },
      problems: result.checks.filter((c) => c.status !== 'ok').map((c) => c.code),
    }
    await audit(request, 'aiRequested', page.title)
    try {
      const s = await assistant.suggest(input)
      return { suggestion: {
        title: fit(s.title, 200), description: fit(s.description, 500), summary: fit(s.summary, 1000), og_title: fit(s.og_title, 200), og_description: fit(s.og_description, 500),
        faq: s.faq.slice(0, 10).map((f) => ({ question: fit(f.question, 300), answer: fit(f.answer, 2000) })).filter((f) => f.question && f.answer),
        advice: s.advice.slice(0, 8).map((a) => fit(a, 500)).filter(Boolean),
      } }
    } catch (error) {
      if (!(error instanceof AiError)) throw error
      request.log.warn({ reason: error.reason, detail: (error.cause as Error | undefined)?.message }, 'AI assistance failed')
      throw new HttpError(502, msg(`ai.${error.reason}`))
    }
  })

  // --- Site settings ---
  app.get('/settings', async () => {
    const { id: _id, blocked_bots, ...s } = await loadSettings(db)
    return {
      values: { ...s, same_as: s.same_as.join('\n'), allowed_bots: AI_BOTS.map((b) => b.agent).filter((a) => !blocked_bots.includes(a)) },
      orgTypes: ORG_TYPES, bots: AI_BOTS,
      ai: { available: !!assistant, limit: config.AI_MONTHLY_LIMIT, used: assistant ? await usage() : 0 },
    }
  })
  app.put('/settings', { schema: { body: SettingsBody } }, async (request, reply) => {
    const parsed = checkAll(settingsForm, request.body)
    if (!parsed.ok) return invalid(reply, parsed.errors)
    const { allowed_bots, ...rest } = parsed.values
    const values: Row = { ...rest, blocked_bots: AI_BOTS.map((b) => b.agent).filter((agent) => !allowed_bots.includes(agent)) }
    // AI means spending money and sending texts to a third party: only an administrator decides on it.
    if (request.user!.role !== 'admin') delete values.ai_enabled
    const entries = Object.entries(values).map(([k, v]) => [k, Array.isArray(v) ? JSON.stringify(v) : v] as const)
    await db.run(`UPDATE seo_settings SET ${entries.map(([k], i) => `${k} = $${i + 1}`).join(', ')}`, entries.map(([, v]) => v))
    await audit(request, 'seoSettingsUpdated')
    return { ok: true }
  })
}

const pick = ({ title, description, canonical_url, noindex, og_title, og_description, og_image, schema_type, author, summary, in_llms, faq, sources }: PageSeo) =>
  ({ title, description, canonical_url, noindex, og_title, og_description, og_image, schema_type, author, summary, in_llms, faq, sources })
