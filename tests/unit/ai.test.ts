import { describe, expect, it } from 'vitest'
import type { SuggestInput } from '../../src/ai/assistant.ts'
import { claudeAssistant } from '../../src/ai/claude.ts'

const input: SuggestInput = { lang: 'fr', editorLang: 'en', siteName: 'Domaine', siteDescription: '', pageTitle: 'Cave', url: 'https://d.fr/cave', text: 'Texte public', problems: ['titleAuto'],
  current: { title: '', description: '', summary: '', faq: [], og_title: '', og_description: '' } }
const good = { title: 'T', description: 'D', summary: 'S', faq: [{ question: 'Q ?', answer: 'R' }], og_title: '', og_description: '', advice: ['A'] }
const requests: { url: string; headers: Headers; body: Record<string, unknown> }[] = []
/** Replaces the network: no request goes out. */
const assistant = (status: number, body: unknown) => claudeAssistant({ apiKey: 'cle-de-test', model: 'claude-opus-5-6', fetch: async (url, init) => {
  requests.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' } })
} })
const message = (over = {}) => ({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [{ type: 'text', text: JSON.stringify(good) }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 }, ...over })

describe('fournisseur Claude', () => {
  it('envoie le texte de la page et rend la proposition', async () => {
    expect(await assistant(200, message()).suggest(input)).toEqual(good)
    const { url, headers, body } = requests.at(-1)!
    expect(url).toMatch(/^https:\/\/api\.anthropic\.com\/v1\/messages/)
    expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
    expect(body).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default', output_config: { effort: 'medium', format: { type: 'json_schema' } } })
    expect(JSON.parse((body.messages as { content: string }[])[0]!.content)).toEqual(input)
  })
  it.each<[string, number, unknown, string]>([
    ['un refus', 200, message({ stop_reason: 'refusal', content: [] }), 'refused'],
    ['une réponse coupée', 200, message({ stop_reason: 'max_tokens' }), 'unusable'],
    ['un format incomplet', 200, message({ content: [{ type: 'text', text: '{"title":"T"}' }] }), 'unusable'],
    ['une surcharge', 529, { type: 'error', error: { type: 'overloaded_error', message: 'x' } }, 'busy'],
    ['une limite atteinte', 429, { type: 'error', error: { type: 'rate_limit_error', message: 'x' } }, 'busy'],
    ['une clé refusée', 401, { type: 'error', error: { type: 'authentication_error', message: 'x' } }, 'account'],
  ])('signale %s', async (_name, status, body, reason) => {
    await expect(assistant(status, body).suggest(input)).rejects.toMatchObject({ reason })
  })
})
