import type { FastifyInstance } from 'fastify'
import { Type } from 'typebox'
import type { Row } from '../db.ts'
import { checkFormToken } from '../security/tokens.ts'
import { checkAll, collapsed, email, rule, trimmed, type Problem } from '../validation.ts'
import { commentTarget, pageSections, type Page } from './pages.ts'

// Texts of the public site, in French.
const said = (empty: string, long: string) => ({ keyword }: Problem) => (keyword === 'minLength' ? empty : long)
const visitor = {
  name: rule(Type.String({ minLength: 1, maxLength: 256 }), { clean: collapsed, error: said('Indiquez votre nom', 'Texte trop long') }),
  company: rule(Type.String({ maxLength: 256 }), { clean: collapsed, error: 'Texte trop long' }),
  email: { check: (raw: unknown) => { const result = email.check(raw); return 'error' in result ? { error: 'Adresse e-mail incorrecte' } : result } },
  body: rule(Type.String({ minLength: 1, maxLength: 5000 }), { clean: trimmed, error: said('Écrivez un message', '5000 caractères au maximum') }),
}
export type FormKind = 'contact' | 'comment'
export type FormResult = { ok: true } | { ok: false; errors: Record<string, string>; values: Row }

/** Saves a message or a comment. Robots (honeypot field) get a normal response, with nothing saved. */
export async function submitVisitorForm(app: FastifyInstance, page: Page, kind: FormKind, body: Row): Promise<FormResult> {
  const values = Object.fromEntries(['name', 'company', 'email', 'body'].map((k) => [k, String(body[k] ?? '')]))
  if (body.site_web) return { ok: true }
  if (!checkFormToken(app.config.SESSION_SECRET, String(body.form_token ?? ''), app.limits.formMinAgeMs)) {
    return { ok: false, values, errors: { form: 'Le formulaire a expiré ou a été envoyé trop vite. Recommencez.' } }
  }
  const parsed = checkAll(visitor, values)
  if (!parsed.ok) return { ok: false, values, errors: parsed.errors }
  const { name, company, email: from, body: text } = parsed.values
  if (kind === 'comment') {
    const target = page.comment_form ? commentTarget(await pageSections(app.db, page.id, 'live')) : undefined
    if (!target) return { ok: false, values, errors: { form: 'Les commentaires sont fermés sur cette page.' } }
    await app.db.run('INSERT INTO comments (page_id, content_id, name, company, email, body) VALUES ($1, $2, $3, $4, $5, $6)', [page.id, target, name, company, from, text])
  } else {
    if (!page.contact_form) return { ok: false, values, errors: { form: 'Le formulaire de contact est fermé sur cette page.' } }
    await app.db.run("INSERT INTO messages (kind, name, company, email, body) VALUES ('contact', $1, $2, $3, $4)", [name, company, from, text])
  }
  if (app.config.MAIL_TO) {
    const subject = kind === 'comment' ? `Commentaire à modérer de ${name}` : `Message du site de ${name}`
    // The message is already saved: an SMTP failure must not make the visitor's submission fail.
    app.mail({ to: app.config.MAIL_TO, replyTo: from, subject, text: `${name}${company ? ` (${company})` : ''} <${from}>\n\n${text}` })
      .catch((error) => app.log.error({ err: error }, 'envoi de la notification'))
  }
  return { ok: true }
}
