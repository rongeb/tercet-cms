import { describe, expect, it } from 'vitest'
import type { Page, Section } from '../../src/domain/pages.ts'
import { slugify } from '../../src/domain/resources.ts'
import { urlOrPath } from '../../src/validation.ts'
import { auditPage, type AuditInput } from '../../src/seo/audit.ts'
import { EMPTY_SEO, buildHead, llmsTxt, robotsTxt, sitemapXml, type Settings } from '../../src/seo/model.ts'
import { createEngine } from '../../src/view.ts'

const settings: Settings = { site_name: 'Domaine', site_description: 'Vins', lang: 'fr', org_type: 'Winery', org_name: 'Domaine', org_logo: '', org_phone: '', org_email: '', org_address: '', same_as: [], default_og_image: '', indexable: true, blocked_bots: [], llms_enabled: true, ai_enabled: false }
const page = { id: 1, title: 'Accueil', slug: 'accueil', scope: 'public', space_id: null, template: 'default', published: true, position: 1, created_at: '2026-01-01', updated_at: '2026-06-01' } as unknown as Page
const good = `<html><head><title>Domaine viticole familial dans le Beaujolais</title><link rel="canonical" href="https://d.fr/"><meta property="og:image" content="https://d.fr/a.jpg"></head><body>
<h1>Domaine</h1><h2>Quels vins ?</h2><p>${'Vin rouge du domaine élevé en cuve. '.repeat(60)} 12 €</p><ul><li>a</li></ul><main><ul><li>b</li></ul></main><img src="/a.jpg" alt="Cave"></body></html>`
const fullSeo = { ...EMPTY_SEO, title: 'Domaine viticole familial dans le Beaujolais', description: 'd'.repeat(120), summary: 's'.repeat(150), author: 'A', faq: [1, 2, 3].map((n) => ({ question: `Q${n} ?`, answer: 'R' })), sources: [{ title: 'S', url: 'https://s.fr' }] }
const input = (over: Partial<AuditInput> = {}): AuditInput => ({ html: good, seo: fullSeo, settings, published: true, modified: new Date('2026-06-01'), now: new Date('2026-07-01'), otherTitles: [], missingFiles: [], ...over })

describe('audit', () => {
  it('donne 100/100 à une page complète', () => {
    const r = auditPage(input())
    expect(r.checks.filter((c) => c.status !== 'ok')).toEqual([])
    expect([r.seo, r.geo]).toEqual([100, 100])
  })
  it('baisse les deux notes d’une page vide', () => {
    const r = auditPage(input({ html: '<html><head><title>x</title></head><body><img src="a"></body></html>', seo: EMPTY_SEO, published: false }))
    expect(r.seo).toBeLessThan(40)
    expect(r.geo).toBeLessThan(40)
  })
  it.each<[string, Partial<AuditInput>, string]>([
    ['H1 absent', { html: good.replace(/<h1>.*?<\/h1>/, '') }, 'h1Missing'],
    ['deux H1', { html: good.replace('<h1>', '<h1>x</h1><h1>') }, 'h1Many'],
    ['niveau sauté', { html: good.replace(/h2>/g, 'h4>') }, 'headingJump'],
    ['alt absent', { html: good.replace(' alt="Cave"', '') }, 'altMissing'],
    ['titre en double', { otherTitles: [fullSeo.title.toUpperCase()] }, 'titleDuplicate'],
    ['fichier manquant', { missingFiles: ['x.jpg'] }, 'filesMissing'],
    ['noindex', { seo: { ...fullSeo, noindex: true } }, 'pageExcluded'],
    ['robot IA bloqué', { settings: { ...settings, blocked_bots: ['PerplexityBot'] } }, 'botsBlocked'],
    ['page ancienne', { now: new Date('2028-01-01') }, 'outdated'],
  ])('signale : %s', (_name, over, code) => {
    expect(auditPage(input(over)).checks.some((c) => c.status !== 'ok' && c.code === code)).toBe(true)
  })
  it('accepte un alt vide (image décorative)', () => {
    expect(auditPage(input({ html: good.replace('alt="Cave"', 'alt=""') })).seo).toBe(100)
  })
  it('ne pénalise pas le blocage des robots d’entraînement', () => {
    expect(auditPage(input({ settings: { ...settings, blocked_bots: ['GPTBot', 'CCBot'] } })).geo).toBe(100)
  })
})

describe('balises', () => {
  const head = (over = {}) => buildHead({ page, seo: { ...EMPTY_SEO, ...over }, settings, sections: [{ id: 1, page_id: 1, title: '', position: 1, contents: [{ html: '<p>Menu</p>' }, { html: `<p>${'Un vrai paragraphe. '.repeat(20)}</p>` }] } as unknown as Section], publicUrl: 'https://d.fr', isHome: false, metas: [{ name: 'viewport', value: 'x' }, { name: 'theme-color', value: '#fff' }] })
  it('empêche de sortir du JSON-LD', () => {
    const h = head({ summary: '</script><script>alert(1)</script>' })
    expect(h.jsonLd).not.toContain('<')
    expect(JSON.parse(h.jsonLd)['@graph'][2].abstract).toContain('</script>')
  })
  it('décrit la page avec son premier vrai paragraphe', () => {
    expect(head().description).toMatch(/^Un vrai paragraphe/)
    expect(head().description.length).toBeLessThanOrEqual(155)
  })
  it('crée canonique, FAQ et exclut les balises gérées', () => {
    const h = head({ faq: [{ question: 'Q ?', answer: 'R' }] })
    expect(h.canonical).toBe('https://d.fr/accueil')
    expect(JSON.parse(h.jsonLd)['@graph'].map((g: { '@type': string }) => g['@type'])).toEqual(['Winery', 'WebSite', 'WebPage', 'FAQPage'])
    expect(h.metas).toEqual([{ name: 'theme-color', value: '#fff' }])
  })
})

describe('fichiers pour les moteurs', () => {
  const entries = [{ url: 'https://d.fr/a?b&c', title: 'A [b]\n# x', summary: 'S', modified: '2026-01-01', inLlms: true }, { url: 'https://d.fr/z', title: 'Z', summary: '', modified: '2026-01-01', inLlms: false }]
  it('sitemap échappé', () => expect(sitemapXml(entries)).toContain('https://d.fr/a?b&#38;c'))
  it('robots.txt', () => {
    expect(robotsTxt({ ...settings, blocked_bots: ['GPTBot'] }, 'https://d.fr')).toBe('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /\n\nSitemap: https://d.fr/sitemap.xml\n')
    expect(robotsTxt({ ...settings, indexable: false }, 'https://d.fr')).toBe('User-agent: *\nDisallow: /\n')
  })
  it('llms.txt', () => {
    const text = llmsTxt(settings, entries)
    expect(text).toContain('- [A \\[b\\] # x](https://d.fr/a?b&c) : S')
    expect(text).not.toContain('/z')
  })
})

describe('saisie', () => {
  it('slug', () => expect(slugify('  L’Été à Lyon ! ')).toBe('l-ete-a-lyon'))
  it.each(['javascript:alert(1)', '//evil.test', 'data:x', '/a"onerror=', 'http:evil'])('refuse %s', (u) => expect(urlOrPath.check(u)).toHaveProperty('error'))
  it.each(['', '/filesbank/a.jpg', 'https://a.fr/b'])('accepte « %s »', (u) => expect(urlOrPath.check(u)).toEqual({ value: u }))
})

describe('Liquid', () => {
  const engine = createEngine(false)
  it('échappe toute valeur', async () => expect(await engine.parseAndRender('{{ v }}', { v: '<script>"' })).toBe('&lt;script&gt;&#34;'))
  it("n'interprète pas un contenu saisi", async () => expect(await engine.parseAndRender('{{ v | raw }}', { v: '{{ secret }}', secret: 'X' })).toBe('{{ secret }}'))
  it("n'accède pas aux prototypes", async () => expect(await engine.parseAndRender('{{ v.constructor }}{{ v.__proto__ }}', { v: {} })).toBe(''))
  it('écrit les dates en anglais, quelle que soit la langue du serveur', async () => expect(await engine.parseAndRender("{{ '2026-12-29T12:00:00Z' | date: '%-d %B %Y' }}")).toBe('29 December 2026'))
  it('refuse un chemin hors du dossier des vues', async () => { await expect(engine.renderFile('../package.json')).rejects.toThrow() })
})
