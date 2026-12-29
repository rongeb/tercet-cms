import type { FastifyInstance } from 'fastify'
import { Type } from 'typebox'
import type { Row } from '../db.ts'
import { checkFormToken } from '../security/tokens.ts'
import { checkAll, collapsed, email, rule, trimmed, type Problem } from '../validation.ts'
import { commentTarget, pageSections, type Page } from './pages.ts'

const said = (empty: string, long: string) => ({ keyword }: Problem) => (keyword === 'minLength' ? empty : long)
const visitor = {
  name: rule(Type.String({ minLength: 1, maxLength: 256 }), { clean: collapsed, error: said('Enter your name', 'Text too long') }),
  company: rule(Type.String({ maxLength: 256 }), { clean: collapsed, error: 'Text too long' }),
  email: { check: (raw: unknown) => { const result = email.check(raw); return 'error' in result ? { error: 'Invalid e-mail address' } : result } },
  body: rule(Type.String({ minLength: 1, maxLength: 5000 }), { clean: trimmed, error: said('Write a message', '5000 characters at most') }),
}
export type FormKind = 'contact' | 'comment'
export type FormResult = { ok: true } | { ok: false; errors: Record<string, string>; values: Row }

/** Saves a message or a comment. Robots (honeypot field) get a normal response, with nothing saved. */
export async function submitVisitorForm(app: FastifyInstance, page: Page, kind: FormKind, body: Row): Promise<FormResult> {
  const values = Object.fromEntries(['name', 'company', 'email', 'body'].map((k) => [k, String(body[k] ?? '')]))
  if (body.website) return { ok: true }
  if (!checkFormToken(app.config.SESSION_SECRET, String(body.form_token ?? ''), app.limits.formMinAgeMs)) {
    return { ok: false, values, errors: { form: 'The form has expired or was sent too fast. Please try again.' } }
  }
  const parsed = checkAll(visitor, values)
  if (!parsed.ok) return { ok: false, values, errors: parsed.errors }
  const { name, company, email: from, body: text } = parsed.values
  if (kind === 'comment') {
    const target = page.comment_form ? commentTarget(await pageSections(app.db, page.id, 'live')) : undefined
    if (!target) return { ok: false, values, errors: { form: 'Comments are closed on this page.' } }
    await app.db.run('INSERT INTO comments (page_id, content_id, name, company, email, body) VALUES ($1, $2, $3, $4, $5, $6)', [page.id, target, name, company, from, text])
  } else {
    if (!page.contact_form) return { ok: false, values, errors: { form: 'The contact form is closed on this page.' } }
    await app.db.run("INSERT INTO messages (kind, name, company, email, body) VALUES ('contact', $1, $2, $3, $4)", [name, company, from, text])
  }
  if (app.config.MAIL_TO) {
    const subject = kind === 'comment' ? `Comment to moderate from ${name}` : `Website message from ${name}`
    // The message is already saved: an SMTP failure must not make the visitor's submission fail.
    app.mail({ to: app.config.MAIL_TO, replyTo: from, subject, text: `${name}${company ? ` (${company})` : ''} <${from}>\n\n${text}` })
      .catch((error) => app.log.error({ err: error }, 'failed to send the notification'))
  }
  return { ok: true }
}
