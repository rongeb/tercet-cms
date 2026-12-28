import { Type } from 'typebox'
import { describe, expect, it } from 'vitest'
import { RESOURCES } from '../../src/domain/resources.ts'
import { msg } from '../../src/messages.ts'
import { checkAll, collapsed, email, numeric, oneOf, rule, text, urlOrPath, type Rule } from '../../src/validation.ts'

const error = (r: Rule, raw: unknown) => { const result = r.check(raw); return 'error' in result ? result.error : null }
const value = (r: Rule, raw: unknown) => { const result = r.check(raw); return 'value' in result ? result.value : result }
/** What a JSON request can contain instead of a text. */
const WRONG = [[], ['a'], {}, 3, true]

describe('règles partagées', () => {
  it('texte : nettoie, puis limite la longueur', () => {
    expect(value(text(5, 1), '  a \n b ')).toBe('a b')
    expect(value(text(5), undefined)).toBe('')
    expect([error(text(5, 1), '  '), error(text(5, 3), 'ab'), error(text(5), 'abcdef')]).toEqual([msg('required'), msg('min', { min: 3 }), msg('max', { max: 5 })])
    for (const raw of WRONG) expect(error(text(5), raw)).toBe(msg('invalid'))
  })
  it('e-mail', () => {
    expect(value(email, ' marie.o\'neil+a@mail.example.fr ')).toBe("marie.o'neil+a@mail.example.fr")
    for (const raw of ['', 'a', 'a@b', '.a@b.fr', 'a..b@c.fr', 'a@b.fr\nBcc: x@y.fr', 'a b@c.fr']) expect([raw, error(email, raw)]).toEqual([raw, msg('email')])
    expect(error(email, `${'a'.repeat(250)}@b.fr`)).toBe(msg('max', { max: 254 }))
    for (const raw of WRONG) expect(error(email, raw)).toBe(msg('invalid'))
  })
  it('adresse : chemin local ou http(s) seulement', () => {
    for (const raw of ['', '/page?a=1', 'https://exemple.fr/a']) expect(value(urlOrPath, raw)).toBe(raw)
    for (const raw of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', 'http://a b', '/a"onclick']) expect([raw, error(urlOrPath, raw)]).toEqual([raw, msg('urlOrPath')])
  })
  it('liste de choix et nombre', () => {
    const color = rule(oneOf(['rouge', 'vert']))
    expect([value(color, 'vert'), error(color, 'bleu'), error(color, undefined)]).toEqual(['vert', msg('choice'), msg('choice')])
    const count = rule(Type.Integer({ minimum: 0 }), { clean: numeric })
    expect([value(count, '12'), value(count, ''), value(count, 3)]).toEqual([12, 0, 3])
    for (const raw of ['x', '1.5', '-1', true, [], ['1']]) expect(error(count, raw)).not.toBeNull()
  })
  it('vérifie la valeur finale', () => {
    const upper = rule(Type.String(), { clean: collapsed, then: (v) => v.toUpperCase(), test: (v) => v !== 'NON', error: 'refus' })
    expect([value(upper, ' oui '), error(upper, 'non')]).toEqual(['OUI', 'refus'])
  })
  it('rend toutes les erreurs, ou seulement les champs prévus', () => {
    const rules = { a: text(5, 1), b: email }
    expect(checkAll(rules, {})).toEqual({ ok: false, errors: { a: msg('required'), b: msg('email') } })
    expect(checkAll(rules, { a: 'x', b: 'a@b.fr', role: 'admin' })).toEqual({ ok: true, values: { a: 'x', b: 'a@b.fr' } })
  })
})

describe('champs du back-office', () => {
  const all = RESOURCES.flatMap((r) => r.fields.map((f) => ({ ...f, name: `${r.key}.${f.name}` })))
  it.each(all)('$name ne lève jamais d’exception et rend un message connu', ({ rule: r }) => {
    for (const raw of [undefined, null, '', 'x', '999999999999', 1e400, 'x'.repeat(600_000), ...WRONG]) {
      const refused = error(r, raw)
      if (refused !== null) expect(refused).toMatch(/^[a-z][\w.]*(\|\{.*\})?$/)
    }
  })
  it.each(all.filter((f) => f.type === 'number'))('$name : nombre entier limité', ({ rule: r }) => {
    expect(value(r, '7')).toBe(7)
    expect([error(r, '1.5'), error(r, '4; DROP'), error(r, '1000001')]).toEqual([msg('integer'), msg('integer'), msg('range', { min: -1000, max: 1_000_000 })])
  })
  it.each(all.filter((f) => f.type === 'html'))('$name : HTML nettoyé et limité', ({ rule: r }) => {
    expect(value(r, '<p onclick="x()">a</p><script>x()</script>')).toBe('<p>a</p>')
    expect(error(r, 'x'.repeat(500_001))).toBe(msg('contentTooLong'))
  })
  it.each(all.filter((f) => f.type === 'checkbox'))('$name : case', ({ rule: r }) => {
    expect([true, '1', 'on', false, '0', undefined, ['on']].map((raw) => value(r, raw))).toEqual([true, true, true, false, false, false, false])
  })
})
