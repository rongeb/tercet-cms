import nodemailer from 'nodemailer'
import type { Config } from './config.ts'

export interface Mail { to: string; subject: string; text: string; replyTo?: string }
export type Mailer = (mail: Mail) => Promise<void>

/** Missing setting, to be reported at startup; nothing if e-mails can be sent. */
export function mailWarning(config: Pick<Config, 'SMTP_URL' | 'MAIL_FROM'>): string | undefined {
  const missing = (['SMTP_URL', 'MAIL_FROM'] as const).filter((name) => !config[name])
  if (missing.length) return `${missing.join(' et ')} absent${missing.length > 1 ? 's' : ''} : aucun e-mail n'est envoyé, le lien « mot de passe oublié » ne peut pas parvenir aux clients`
}

/** Without SMTP configured, nothing is sent; the missing configuration is reported at startup. */
export function createMailer(config: Config): Mailer {
  if (!config.SMTP_URL || !config.MAIL_FROM) return async () => {}
  const transport = nodemailer.createTransport(config.SMTP_URL)
  const from = config.MAIL_FROM
  // Text only, with no attachment and no access to files or URLs; line breaks are removed from the subject.
  return async ({ subject, ...mail }) => {
    await transport.sendMail({ from, subject: subject.replace(/[\r\n]+/g, ' '), ...mail, disableFileAccess: true, disableUrlAccess: true })
  }
}
