import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LOCALES, ROOT } from '../../src/config.ts'
import { CONTENT_TYPES, RESOURCES } from '../../src/domain/resources.ts'
import { french, frenchLabel, msg, parseMessage } from '../../src/messages.ts'

type Tree = { [key: string]: Tree | string }
const read = (name: string) => JSON.parse(readFileSync(resolve(ROOT, `locales/${name}.json`), 'utf8')) as Tree
const flat = (tree: Tree, path = ''): Record<string, string> => Object.assign({}, ...Object.entries(tree).map(([k, v]) => (typeof v === 'string' ? { [path + k]: v } : flat(v, `${path}${k}.`))))
const texts = Object.fromEntries(LOCALES.map((l) => [l, flat(read(l))]))
const sources = (dir: string, ends: RegExp) => readdirSync(resolve(ROOT, dir), { recursive: true, encoding: 'utf8' }).filter((f) => ends.test(f)).map((f) => readFileSync(resolve(ROOT, dir, f), 'utf8')).join('\n')
const server = sources('src', /\.ts$/)
const ui = sources('admin/src', /\.(ts|vue)$/)
const found = (text: string, pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map((m) => m[1]!))]
const missing = (keys: string[]) => keys.filter((k) => LOCALES.some((l) => !texts[l]![k]))

describe('traductions', () => {
  it('ont les mêmes clés et les mêmes paramètres dans toutes les langues', () => {
    expect(Object.keys(texts.fr!).sort()).toEqual(Object.keys(texts.en!).sort())
    const params = (text: string) => found(text, /\{(\w+)\}/g).sort()
    for (const [key, text] of Object.entries(texts.en!)) expect([key, ...params(texts.fr![key]!)]).toEqual([key, ...params(text)])
  })
  it('ne contiennent pas de caractère que vue-i18n interpréterait', () => {
    for (const l of LOCALES) for (const [key, text] of Object.entries(texts[l]!)) expect([key, /@|\{(?!\w+\})/.test(text)]).toEqual([key, false])
  })
  it('couvrent tous les messages du serveur', () => {
    const codes = [...found(server, /msg\('([\w.]+)'/g), ...found(server, /msg\([^)]*\? '([\w.]+)'/g), 'csrf', 'tooLarge', 'server', 'request', 'invalid', 'network',
      ...['refused', 'unusable', 'busy', 'account', 'unavailable'].map((r) => `ai.${r}`)]
    expect(codes.length).toBeGreaterThan(40)
    expect(missing(codes.map((c) => `errors.${c}`))).toEqual([])
  })
  it('couvrent listes, formulaires, options et journal', () => {
    const keys = RESOURCES.flatMap((r) => [
      ...['title', 'one', ...(r.noCreate ? [] : ['new']), ...(r.intro ? ['intro'] : []), ...(r.deleteWarning ? ['deleteWarning'] : [])].map((k) => `${r.key}.${k}`),
      ...r.columns.map((c) => `${r.key}.columns.${c.key}`), ...r.fields.flatMap((f) => [`${r.key}.fields.${f.name}`, ...(f.help ? [`${r.key}.help.${f.name}`] : [])]),
    ]).map((k) => `resources.${k}`)
    const options = [...CONTENT_TYPES.map((o) => `type.${o.value}`), 'scope.public', 'scope.private', 'status.pending', 'status.visible', 'status.hidden', 'role.user', 'role.admin', 'state.draft', 'state.live', 'state.changed'].map((k) => `options.${k}`)
    const actions = [...found(server, /audit\(request, '(\w+)'/g), 'created', 'updated', 'published', 'unpublished'].map((a) => `audit.actions.${a}`)
    expect(missing([...keys, ...options, ...actions])).toEqual([])
  })
  it('couvrent les textes demandés par l’interface', () => {
    expect(missing(found(ui, /\bt\('([\w.-]+)'[,)]/g))).toEqual([])
    // Keys built in PageHistoryView.
    expect(missing([...['draft', 'live', 'changed'].map((s) => `history.state.${s}`), ...['discard', 'restore'].flatMap((k) => ['', 'Title', 'Text', 'Done'].map((e) => `history.${k}${e}`))])).toEqual([])
  })
  it('couvrent chaque point de l’audit SEO', () => {
    const checks = readFileSync(resolve(ROOT, 'src/seo/audit.ts'), 'utf8')
    const codes = Object.keys((read('en').seo as Tree).checks!)
    for (const code of codes) expect([code, checks.includes(`'${code}'`)]).toEqual([code, true])
  })
})

describe('messages', () => {
  it('transportent un code et ses paramètres', () => {
    expect(parseMessage(msg('max', { max: 12 }))).toEqual({ code: 'max', params: { max: 12 } })
    expect(parseMessage('Invalid input: expected string')).toEqual({ code: 'invalid' })
  })
  it('sont lisibles en français sur l’extranet', () => {
    expect(french(msg('password.short', { min: 12 }))).toBe('Le mot de passe doit contenir au moins 12 caractères')
    expect(french('Texte déjà rédigé')).toBe('Texte déjà rédigé')
    expect(frenchLabel('resources.members.fields.first_name')).toBe('Prénom')
  })
})
