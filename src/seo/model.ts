import type { Queryable, Row } from '../db.ts'
import type { Page, Section, Source as Tables } from '../domain/pages.ts'
import { toText } from '../security/html.ts'

export interface Faq { question: string; answer: string }
export interface Source { title: string; url: string }
export interface PageSeo {
  title: string; description: string; canonical_url: string; noindex: boolean
  og_title: string; og_description: string; og_image: string
  schema_type: string; author: string; summary: string; faq: Faq[]; sources: Source[]; in_llms: boolean; updated_at: Date | null
}
export interface Settings {
  site_name: string; site_description: string; lang: string
  org_type: string; org_name: string; org_logo: string; org_phone: string; org_email: string; org_address: string
  same_as: string[]; default_og_image: string; indexable: boolean; blocked_bots: string[]; llms_enabled: boolean; ai_enabled: boolean
}
export const PAGE_TYPES = ['WebPage', 'Article', 'BlogPosting', 'AboutPage', 'ContactPage', 'CollectionPage']
export const ORG_TYPES = ['Organization', 'LocalBusiness', 'LodgingBusiness', 'Winery', 'Restaurant', 'Store', 'ProfessionalService', 'EducationalOrganization', 'NGO', 'Person']

export const EMPTY_SEO: PageSeo = {
  title: '', description: '', canonical_url: '', noindex: false, og_title: '', og_description: '', og_image: '',
  schema_type: 'WebPage', author: '', summary: '', faq: [], sources: [], in_llms: true, updated_at: null,
}
export const loadSettings = async (db: Queryable) => (await db.one<Row & Settings>('SELECT * FROM seo_settings'))!
export const loadSeo = async (db: Queryable, pageId: number, source: Tables): Promise<PageSeo> =>
  (await db.one<Row & PageSeo>(`SELECT * FROM ${source === 'live' ? 'live_page_seo' : 'page_seo'} WHERE page_id = $1`, [pageId])) ?? EMPTY_SEO

export interface Head {
  lang: string; title: string; description: string; canonical: string; robots: string; siteName: string
  ogTitle: string; ogDescription: string; ogImage: string; ogType: string; metas: { name: string; value: string }[]
  jsonLd: string; summary: string; faq: Faq[]; sources: Source[]; author: string; modified: string
}
export interface HeadInput {
  page: Page; seo: PageSeo; settings: Settings; sections: Section[]; publicUrl: string; isHome: boolean
  metas: { name: string; value: string }[]
}

const absolute = (base: string, url: string) => (url ? new URL(url, `${base}/`).href : '')
export const pageUrl = (base: string, page: { slug: string }, isHome: boolean) => (isHome ? `${base}/` : `${base}/${page.slug}`)
// Already produced by the application: old tags with the same name would be duplicates.
const MANAGED = ['viewport', 'description', 'robots', 'author', 'charset']

/** First real paragraph: avoids describing the page with the menu text. */
const firstParagraph = (sections: Section[]) => {
  for (const { html } of sections.flatMap((s) => s.contents)) {
    for (const [paragraph] of html.matchAll(/<p[\s>][\s\S]*?<\/p>/gi)) {
      const text = toText(paragraph)
      if (text.length >= 60) return text
    }
  }
  return ''
}
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`)

export function lastModified(page: Page, seo: PageSeo, sections: Section[]): Date {
  const dates = [page.updated_at, seo.updated_at, ...sections.flatMap((s) => s.contents.map((c) => c.updated_at))]
  return new Date(Math.max(...dates.filter(Boolean).map((d) => new Date(d as string).getTime())))
}

export function buildHead({ page, seo, settings, sections, publicUrl, isHome, metas }: HeadInput): Head {
  const canonical = seo.canonical_url ? absolute(publicUrl, seo.canonical_url) : pageUrl(publicUrl, page, isHome)
  const title = seo.title || (isHome ? settings.site_name : `${page.title} – ${settings.site_name}`)
  const text = firstParagraph(sections)
  const description = seo.description || cut(seo.summary || (isHome && settings.site_description) || text, 155)
  const image = absolute(publicUrl, seo.og_image || settings.default_og_image)
  const modified = lastModified(page, seo, sections).toISOString()
  const author = seo.author || metas.find((m) => m.name.toLowerCase() === 'author')?.value || ''
  const article = ['Article', 'BlogPosting'].includes(seo.schema_type)
  const orgId = `${publicUrl}/#organization`
  const orgName = settings.org_name || settings.site_name

  const graph: Row[] = [
    clean({ '@type': settings.org_type, '@id': orgId, name: orgName, url: `${publicUrl}/`,
      ...(settings.org_type === 'Person' ? { image: absolute(publicUrl, settings.org_logo) } : { logo: absolute(publicUrl, settings.org_logo) }),
      telephone: settings.org_phone, email: settings.org_email, address: settings.org_address, sameAs: settings.same_as }),
    clean({ '@type': 'WebSite', '@id': `${publicUrl}/#website`, url: `${publicUrl}/`, name: settings.site_name,
      description: settings.site_description, inLanguage: settings.lang, publisher: { '@id': orgId } }),
    clean({ '@type': seo.schema_type, '@id': `${canonical}#page`, url: canonical, name: title, ...(article ? { headline: cut(title, 110) } : {}),
      description, abstract: seo.summary, inLanguage: settings.lang, isPartOf: { '@id': `${publicUrl}/#website` },
      datePublished: new Date(page.created_at).toISOString(), dateModified: modified, primaryImageOfPage: image ? { '@type': 'ImageObject', url: image } : '',
      author: author ? { '@type': 'Person', name: author } : article ? { '@id': orgId } : '', publisher: { '@id': orgId },
      citation: seo.sources.map((s) => ({ '@type': 'CreativeWork', name: s.title, url: s.url })) }),
  ]
  if (seo.faq.length) {
    graph.push({ '@type': 'FAQPage', '@id': `${canonical}#faq`, isPartOf: { '@id': `${canonical}#page` },
      mainEntity: seo.faq.map((f) => ({ '@type': 'Question', name: f.question, acceptedAnswer: { '@type': 'Answer', text: f.answer } })) })
  }
  return {
    lang: settings.lang, title, description, canonical, siteName: settings.site_name,
    robots: settings.indexable && !seo.noindex ? 'index, follow, max-image-preview:large' : 'noindex, nofollow',
    ogTitle: seo.og_title || title, ogDescription: seo.og_description || description, ogImage: image, ogType: article ? 'article' : 'website',
    metas: metas.filter((m) => !MANAGED.includes(m.name.toLowerCase())),
    // "<" is encoded: a value containing </script> cannot close the tag.
    jsonLd: JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' '),
    summary: seo.summary, faq: seo.faq, sources: seo.sources, author, modified,
  }
}

const clean = (value: Row): Row => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== '' && v != null && !(Array.isArray(v) && !v.length)))

export interface Entry { url: string; title: string; summary: string; modified: string; inLlms: boolean }

const xml = (v: string) => v.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)
export const sitemapXml = (entries: Entry[]) => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${entries.map((e) => `  <url><loc>${xml(e.url)}</loc><lastmod>${e.modified}</lastmod></url>`).join('\n')}
</urlset>
`
export function robotsTxt(settings: Settings, publicUrl: string): string {
  if (!settings.indexable) return 'User-agent: *\nDisallow: /\n'
  const blocked = settings.blocked_bots.map((agent) => `User-agent: ${agent}\nDisallow: /\n`)
  return [...blocked, `User-agent: *\nAllow: /\n`, `Sitemap: ${publicUrl}/sitemap.xml\n`].join('\n')
}
const md = (v: string) => v.replace(/\s+/g, ' ').replace(/[[\]]/g, '\\$&').trim()
export const llmsTxt = (settings: Settings, entries: Entry[]) => [
  `# ${md(settings.site_name)}`, ...(settings.site_description ? [`> ${md(settings.site_description)}`] : []),
  '## Pages', entries.filter((e) => e.inLlms).map((e) => `- [${md(e.title)}](${e.url})${e.summary ? ` : ${md(e.summary)}` : ''}`).join('\n'),
].join('\n\n') + '\n'
