import { createServer, type AddressInfo, type Server } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { createMailer } from '../../src/mailer.ts'

let server: Server | undefined
afterEach(() => { server?.close(); server = undefined })

/** Smallest possible mail server: accepts one message, or refuses the recipient. */
async function smtp(refuse = false) {
  const received = { commands: [] as string[], message: '' }
  server = createServer((socket) => {
    let inMessage = false
    const answer = (line: string) => socket.write(`${line}\r\n`)
    answer('220 essai')
    let rest = ''
    socket.on('error', () => {}).on('data', (part) => {
      rest += part
      for (let end = rest.indexOf('\r\n'); end >= 0; end = rest.indexOf('\r\n')) {
        const line = rest.slice(0, end)
        rest = rest.slice(end + 2)
        if (inMessage) {
          if (line === '.') { inMessage = false; answer('250 reçu') } else received.message += `${line}\n`
          continue
        }
        received.commands.push(line)
        if (line === 'DATA') { inMessage = true; answer('354 continuez') } else if (line === 'QUIT') { answer('221 fin'); socket.end() } else answer(refuse && line.startsWith('RCPT') ? '550 inconnu' : '250 ok')
      }
    })
  })
  await new Promise<void>((done) => { server!.listen(0, '127.0.0.1', done) })
  return { received, url: `smtp://127.0.0.1:${(server.address() as AddressInfo).port}` }
}
const mailer = (env: Record<string, string>) => createMailer(loadConfig({ NODE_ENV: 'test', PUBLIC_URL: 'http://localhost:3000', DATABASE_URL: 'postgres://x', SESSION_SECRET: 's'.repeat(40), ...env }))
const MAIL = { to: 'equipe@site.test', replyTo: 'lea@site.test', subject: 'Message de Léa', text: 'Bonjour' }

describe('envoi d’e-mails', () => {
  it('part de l’adresse du site, avec réponse au visiteur', async () => {
    const { url, received } = await smtp()
    await mailer({ SMTP_URL: url, MAIL_FROM: 'site@site.test' })(MAIL)
    expect(received.commands).toEqual(expect.arrayContaining(['MAIL FROM:<site@site.test>', 'RCPT TO:<equipe@site.test>']))
    expect(received.message).toMatch(/^From: site@site\.test$/m)
    expect(received.message).toMatch(/^Reply-To: lea@site\.test$/m)
    expect(received.message).toMatch(/^Content-Type: text\/plain/m)
  })
  it('ne laisse pas un objet ajouter un destinataire', async () => {
    const { url, received } = await smtp()
    await mailer({ SMTP_URL: url, MAIL_FROM: 'site@site.test' })({ ...MAIL, subject: 'Bonjour\r\nBcc: pirate@evil.test\n\nCorps' })
    expect(received.commands.filter((c) => c.startsWith('RCPT'))).toEqual(['RCPT TO:<equipe@site.test>'])
    expect(received.message).toMatch(/^Subject: Bonjour Bcc: pirate@evil\.test Corps$/m)
    expect(received.message).not.toMatch(/^Bcc:/m)
  })
  it('signale un refus du serveur à l’appelant', async () => {
    const { url } = await smtp(true)
    await expect(mailer({ SMTP_URL: url, MAIL_FROM: 'site@site.test' })(MAIL)).rejects.toThrow(/550/)
  })
  it.each([{}, { SMTP_URL: 'smtp://127.0.0.1:1' }, { MAIL_FROM: 'site@site.test' }])('n’envoie rien et n’échoue pas si un réglage manque : %o', async (env) => {
    await expect(mailer(env as Record<string, string>)(MAIL)).resolves.toBeUndefined()
  })
})
