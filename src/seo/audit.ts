import { parse } from 'node-html-parser'
import type { Params } from '../messages.ts'
import { SEARCH_BOTS } from './bots.ts'
import type { PageSeo, Settings } from './model.ts'

export type Status = 'ok' | 'warn' | 'fail'
export interface Check { area: 'seo' | 'geo'; status: Status; weight: number; /** Translated by seo.checks.<code>.label and .advice. */ code: string; params?: Params }
export interface AuditInput {
  /** Final HTML of the page, as received by a robot. */
  html: string
  seo: PageSeo
  settings: Settings
  published: boolean
  modified: Date
  /** Titles of the other public pages, to spot duplicates. */
  otherTitles: string[]
  missingFiles: string[]
  now?: Date
}
export interface AuditResult { seo: number; geo: number; checks: Check[] }

/** Fixed rules, with no external service. The thresholds are common practice, not ranking guarantees. */
export function auditPage(input: AuditInput): AuditResult {
  const { seo, settings, now = new Date() } = input
  const root = parse(input.html, { comment: false })
  for (const node of root.querySelectorAll('script, style, noscript, template')) node.remove()
  const main = root.querySelector('body') ?? root
  const text = main.structuredText.replace(/\s+/g, ' ').trim()
  const words = text.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w)).length
  const title = root.querySelector('title')?.text.trim() ?? ''
  const headings = main.querySelectorAll('h1, h2, h3, h4, h5, h6').filter((h) => h.text.trim())
  const levels = headings.map((h) => Number(h.tagName[1]))
  const h1 = levels.filter((l) => l === 1).length
  const jump = levels.findIndex((l, i) => i > 0 && l - levels[i - 1]! > 1)
  const images = main.querySelectorAll('img')
  // alt="" is correct for a decorative image; only the absence of the attribute is an error.
  const noAlt = images.filter((i) => i.getAttribute('alt') === undefined).length
  const emptyLinks = main.querySelectorAll('a[href]').filter((a) =>
    !a.text.trim() && !a.getAttribute('aria-label') && !a.getAttribute('title') && !a.querySelectorAll('img').some((i) => i.getAttribute('alt'))).length
  const insecure = main.querySelectorAll('img, video, audio, iframe, source').filter((n) => n.getAttribute('src')?.startsWith('http://')).length
  const external = main.querySelectorAll('a[href^="http"]').filter((a) => !a.getAttribute('href')!.startsWith(root.querySelector('link[rel=canonical]')?.getAttribute('href')?.split('/').slice(0, 3).join('/') ?? '\0')).length
  const questions = headings.filter((h) => /\?\s*$/.test(h.text)).length
  const lists = main.querySelectorAll('table, ol, main ul, section ul').length
  const figures = (text.match(/\d+(?:[.,]\d+)?\s?(?:%|€|\$|km|m²|m|kg|ha|years?|ans?|h|min|people|personnes|customers|clients)(?=[\s.,;)]|$)/gi) ?? []).length
  const blockedSearch = settings.blocked_bots.filter((b) => SEARCH_BOTS.includes(b))
  const months = (now.getTime() - input.modified.getTime()) / (30.4 * 86_400_000)

  const checks: Check[] = []
  const add = (area: Check['area'], weight: number, status: Status, code: string, params?: Params) => checks.push({ area, weight, status, code, ...(params ? { params } : {}) })

  // --- SEO ---
  if (!input.published) add('seo', 10, 'fail', 'unpublished')
  else if (!settings.indexable) add('seo', 10, 'fail', 'siteExcluded')
  else if (seo.noindex) add('seo', 10, 'fail', 'pageExcluded')
  else add('seo', 10, 'ok', 'indexable')

  if (!seo.title) add('seo', 15, 'warn', 'titleAuto')
  else if (title.length < 30 || title.length > 60) add('seo', 15, 'warn', 'titleLength', { n: title.length })
  else add('seo', 15, 'ok', 'titleOk')
  if (input.otherTitles.some((t) => t.toLowerCase() === title.toLowerCase())) add('seo', 5, 'fail', 'titleDuplicate')
  else add('seo', 5, 'ok', 'titleUnique')

  if (!seo.description) add('seo', 15, 'fail', 'descriptionMissing')
  else if (seo.description.length < 70 || seo.description.length > 160) add('seo', 15, 'warn', 'descriptionLength', { n: seo.description.length })
  else add('seo', 15, 'ok', 'descriptionOk')

  if (h1 === 1) add('seo', 10, 'ok', 'h1Ok')
  else if (h1) add('seo', 10, 'warn', 'h1Many', { n: h1 })
  else add('seo', 10, 'fail', 'h1Missing')
  if (jump > 0) add('seo', 5, 'warn', 'headingJump', { heading: headings[jump]!.text.trim().slice(0, 60) })
  else if (headings.length) add('seo', 5, 'ok', 'headingsOk')
  else add('seo', 5, 'warn', 'headingsMissing')

  if (noAlt) add('seo', 10, noAlt > images.length / 2 ? 'fail' : 'warn', 'altMissing', { n: noAlt, total: images.length })
  else add('seo', 10, 'ok', images.length ? 'altOk' : 'noImage')
  if (input.missingFiles.length) add('seo', 10, 'fail', 'filesMissing', { n: input.missingFiles.length, list: `${input.missingFiles.slice(0, 5).join(', ')}${input.missingFiles.length > 5 ? '…' : ''}` })
  else add('seo', 10, 'ok', 'filesOk')

  if (words < 300) add('seo', 10, words < 100 ? 'fail' : 'warn', 'wordsFew', { n: words })
  else add('seo', 10, 'ok', 'wordsOk', { n: words })
  if (emptyLinks) add('seo', 5, 'warn', 'linksEmpty', { n: emptyLinks })
  else add('seo', 5, 'ok', 'linksOk')
  add('seo', 5, root.querySelector('meta[property="og:image"]') ? 'ok' : 'warn', root.querySelector('meta[property="og:image"]') ? 'shareImageOk' : 'shareImageMissing')
  if (insecure) add('seo', 5, 'fail', 'insecure', { n: insecure })

  // --- GEO ---
  if (blockedSearch.length) add('geo', 15, blockedSearch.length === SEARCH_BOTS.length ? 'fail' : 'warn', 'botsBlocked', { list: blockedSearch.join(', ') })
  else if (input.published && settings.indexable && !seo.noindex) add('geo', 15, 'ok', 'botsOk')
  else add('geo', 15, 'fail', 'botsExcluded')

  if (!seo.summary) add('geo', 20, 'fail', 'summaryMissing')
  else if (seo.summary.length < 80 || seo.summary.length > 400) add('geo', 20, 'warn', 'summaryLength', { n: seo.summary.length })
  else add('geo', 20, 'ok', 'summaryOk')

  if (!seo.faq.length) add('geo', 20, 'fail', 'faqMissing')
  else if (seo.faq.length < 3) add('geo', 20, 'warn', 'faqFew', { n: seo.faq.length })
  else add('geo', 20, 'ok', 'faqOk', { n: seo.faq.length })

  const either = (weight: number, ok: unknown, good: string, bad: string) => add('geo', weight, ok ? 'ok' : 'warn', ok ? good : bad)
  either(10, settings.org_name && settings.site_description, 'orgOk', 'orgMissing')
  either(10, seo.author || root.querySelector('meta[name=author]'), 'authorOk', 'authorMissing')
  if (months > 12) add('geo', 10, 'warn', 'outdated', { n: Math.floor(months) })
  else add('geo', 10, 'ok', 'recent')
  either(10, seo.sources.length || external, 'sourcesOk', 'sourcesMissing')
  either(5, questions || seo.faq.length, 'questionsOk', 'questionsMissing')
  either(5, lists, 'listsOk', 'listsMissing')
  either(5, figures, 'figuresOk', 'figuresMissing')
  if (!settings.llms_enabled || !seo.in_llms) add('geo', 3, 'warn', 'llmsMissing')

  const score = (area: Check['area']) => {
    const own = checks.filter((c) => c.area === area)
    const total = own.reduce((sum, c) => sum + c.weight, 0)
    return Math.round((100 * own.reduce((sum, c) => sum + c.weight * (c.status === 'ok' ? 1 : c.status === 'warn' ? 0.5 : 0), 0)) / total)
  }
  return { seo: score('seo'), geo: score('geo'), checks }
}
