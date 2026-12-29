import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { loadConfig } from '../../src/config.ts'
import { mailWarning } from '../../src/mailer.ts'
import { identityProviders } from '../../src/security/identity.ts'
import { cleanHtml, toText } from '../../src/security/html.ts'
import { checkPassword, hashPassword, passwordProblem } from '../../src/security/password.ts'
import { checkFormToken, issueFormToken } from '../../src/security/tokens.ts'
import { ACCEPTED, MAX_UPLOAD_BYTES, iconFor, UploadError, restoreImage, rotateImage, safePath, storeUpload } from '../../src/security/uploads.ts'

describe('mots de passe', () => {
  it('vérifie un mot de passe argon2id', async () => {
    const account = { password_hash: await hashPassword('une phrase assez longue') }
    expect(account.password_hash).toMatch(/^\$argon2id\$/)
    expect(await checkPassword(account, 'une phrase assez longue')).toBe(true)
    expect(await checkPassword(account, 'autre')).toBe(false)
  })
  it('refuse un compte inconnu et un mot de passe démesuré', async () => {
    expect(await checkPassword(undefined, 'compte-inexistant')).toBe(false)
    expect(await checkPassword(undefined, 'x'.repeat(10_000))).toBe(false)
  })
  it.each([['court', []], ['lgvcmsAdmin123', []], ['aaaaaaaaaaaaaaa', []], ['dupont-2026-ete', ['dupont']]])('refuse %s', (p, id) => {
    expect(passwordProblem(p, id)).toBeTruthy()
  })
  it('accepte une phrase', () => expect(passwordProblem('cheval agrafe correct pile', ['admin'])).toBeUndefined())
})

describe('nettoyage du HTML', () => {
  it.each([
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<a href="java&#x09;script:alert(1)">x</a>',
    '<div href="javascript:alert(1)">x</div>', '<svg onload=alert(1)>', '<iframe src="https://evil.test/"></iframe>', '<iframe srcdoc="<script>1</script>"></iframe>',
    '<object data="x"></object>', '<base href="//evil.test">', '<form action="//evil.test"><input name="p"></form>', '<img src="//evil.test/x">',
    '<a href="data:text/html,<script>1</script>">x</a>', '<math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>',
  ])('neutralise %s', (html) => {
    const clean = cleanHtml(html)
    expect(clean).not.toMatch(/<(script|svg|object|base|form|input|style)|on\w+=|javascript:|srcdoc|evil\.test|data:text/i)
  })
  it('conserve la mise en page du thème', () => {
    const html = '<div class="nf-item" data-filter=".vin" style="width:50%"><img src="/filesbank/a.jpg" alt="Vin" /></div>'
    expect(cleanHtml(html)).toBe(html)
  })
  it('protège les liens ouverts dans un nouvel onglet', () => expect(cleanHtml('<a href="https://a.fr" target="_blank">x</a>')).toContain('rel="noopener noreferrer"'))
  it('extrait le texte', () => expect(toText('<h1>A</h1><p>B &amp; C</p>')).toBe('A B & C'))
})

describe('jeton de formulaire', () => {
  const secret = 's'.repeat(32)
  const t = issueFormToken(secret, 1_000_000)
  it('respecte la durée minimale et maximale', () => {
    expect(checkFormToken(secret, t, 2000, 1_003_000)).toBe(true)
    expect(checkFormToken(secret, t, 2000, 1_000_500)).toBe(false)
    expect(checkFormToken(secret, t, 2000, 1_000_000 + 5 * 3600_000)).toBe(false)
  })
  it('refuse une falsification', () => {
    expect(checkFormToken(secret, t.replace('1000000', '1000001'), 0, 1_003_000)).toBe(false)
    expect(checkFormToken('autre'.repeat(8), t, 0, 1_003_000)).toBe(false)
    expect(checkFormToken(secret, '', 0)).toBe(false)
  })
})

describe('fichiers envoyés', () => {
  let dir = ''
  beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'tercet-')) })
  afterAll(() => rm(dir, { recursive: true, force: true }))
  const png = () => sharp({ create: { width: 40, height: 20, channels: 3, background: '#f00' } }).png().toBuffer()

  it('renomme le fichier et crée une vignette', async () => {
    const stored = await storeUpload(dir, '../../Été à la mer.PNG', await png())
    expect(stored.name).toMatch(/^ete-a-la-mer-[0-9a-f]{12}\.png$/)
    expect(await readdir(dir)).toEqual(expect.arrayContaining([stored.name, stored.thumbnail]))
  })
  it('retire les métadonnées et le code ajouté après l’image', async () => {
    const stored = await storeUpload(dir, 'a.png', Buffer.concat([await png(), Buffer.from('<?php system($_GET[0]); ?>')]))
    const { readFile } = await import('node:fs/promises')
    expect((await readFile(join(dir, stored.name))).includes('<?php')).toBe(false)
  })
  it.each([['shell.php', '<?php ?>'], ['faux.svg', '<html><svg/></html>'], ['bombe.svg', '<!DOCTYPE svg [<!ENTITY a "aa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>'], ['faux.bmp', 'BM<?php ?>'], ['x.html', '<p>'], ['faux.png', '<?php ?>'], ['faux.pdf', '<html>'], ['x.php.jpg', '<?php ?>'], ['vide.txt', '']])('refuse %s', async (name, body) => {
    await expect(storeUpload(dir, name, Buffer.from(body))).rejects.toThrow(UploadError)
  })
  it('accepte un SVG et en retire scripts et liens externes', async () => {
    const { readFile } = await import('node:fs/promises')
    const svg = `<?xml version="1.0"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
      <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script>
      <style>@import url(https://evil.test/a.css); .a { fill: red } .b { fill: url(https://evil.test/b) }</style><defs><linearGradient id="g"><stop offset="0" stop-color="#fff"/></linearGradient></defs>
      <foreignObject><iframe src="https://evil.test"/></foreignObject><a xlink:href="javascript:alert(3)"><rect class="a" width="5" height="5" fill="url(#g)" onclick="alert(4)"/></a>
      <image href="https://evil.test/x.png"/><use xlink:href="#g"/><animate attributeName="href" to="javascript:alert(5)"/><path d="M0 0L5 5"/></svg>`
    const stored = await storeUpload(dir, 'Logo.svg', Buffer.from(svg))
    expect(stored.name).toMatch(/^logo-[0-9a-f]{12}\.svg$/)
    const clean = await readFile(join(dir, stored.name), 'utf8')
    expect(clean).not.toMatch(/script|on(load|click)|evil\.test|foreignObject|iframe|@import/i)
    for (const kept of ['viewBox="0 0 10 10"', 'linearGradient', 'url(#g)', 'M0 0L5 5', 'fill: red']) expect(clean).toContain(kept)
    expect(stored.thumbnail).toBeTruthy()
  })
  it('convertit un BMP en PNG', async () => {
    const { readFile } = await import('node:fs/promises')
    // 2 × 1 pixels in 24 bits: blue then red, stored in blue, green, red order.
    const bmp = Buffer.alloc(62)
    bmp.write('BM'); bmp.writeUInt32LE(62, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(2, 18); bmp.writeInt32LE(1, 22)
    bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(8, 34); bmp.set([255, 0, 0, 0, 0, 255], 54)
    const stored = await storeUpload(dir, 'plan.bmp', bmp)
    expect(stored).toMatchObject({ ext: 'png' })
    const { data, info } = await sharp(await readFile(join(dir, stored.name))).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    expect([info.width, info.height, ...data]).toEqual([2, 1, 0, 0, 255, 255, 0, 0])
    // Giant dimensions announced by a small file: refused before any allocation.
    bmp.writeInt32LE(60_000, 18); bmp.writeInt32LE(60_000, 22)
    await expect(storeUpload(dir, 'bombe.bmp', bmp)).rejects.toThrow(UploadError)
  })
  it('accepte un texte, mais pas un fichier binaire renommé', async () => {
    expect(await storeUpload(dir, 'liste.csv', Buffer.from('nom;ville\nLéa;Lyon'))).toMatchObject({ ext: 'csv', thumbnail: null })
    for (const [name, data] of [['a.txt', Buffer.from('a\0b')], ['b.txt', await png()], ['c.jpg', await png()], ['d.pdf', await png()]] as const) await expect(storeUpload(dir, name, data), name).rejects.toThrow('upload.mismatch')
  })
  it('refuse un fichier trop lourd', async () => {
    await expect(storeUpload(dir, 'gros.txt', Buffer.alloc(MAX_UPLOAD_BYTES + 1, 'a'))).rejects.toThrow('upload.size')
  })
  it('donne une icône à chaque type accepté', async () => {
    const icons = await readdir('public/assets')
    for (const ext of ACCEPTED) expect(icons, ext).toContain(iconFor(ext))
  })
  it('garde visible un BMP 32 bits dont la transparence n’est pas renseignée', async () => {
    const { readFile } = await import('node:fs/promises')
    // 2 × 1 pixels, blue then red; the four masks say where each colour and the transparency are.
    const bmp = (alpha: number) => {
      const data = Buffer.alloc(78)
      data.write('BM'); data.writeUInt32LE(78, 2); data.writeUInt32LE(70, 10); data.writeUInt32LE(40, 14); data.writeInt32LE(2, 18); data.writeInt32LE(1, 22)
      data.writeUInt16LE(1, 26); data.writeUInt16LE(32, 28); data.writeUInt32LE(6, 30); data.writeUInt32LE(8, 34)
      ;[0xff0000, 0xff00, 0xff, 0xff000000].forEach((mask, i) => data.writeUInt32LE(mask, 54 + 4 * i))
      data.set([255, 0, 0, alpha, 0, 0, 255, 0], 70)
      return data
    }
    const pixels = async (alpha: number) => [...await sharp(await readFile(join(dir, (await storeUpload(dir, 'a.bmp', bmp(alpha))).name))).ensureAlpha().raw().toBuffer()]
    expect(await pixels(0)).toEqual([0, 0, 255, 255, 255, 0, 0, 255])
    expect(await pixels(128)).toEqual([0, 0, 255, 128, 255, 0, 0, 0])
    await expect(storeUpload(dir, 'coupe.bmp', bmp(0).subarray(0, 72))).rejects.toThrow(UploadError)
  })
  it.each(['../x', '..', 'a/b', '..\\x', 'C:\\x', ''])('ne sort pas du dossier : %s', (name) => expect(() => safePath(dir, name)).toThrow(UploadError))
  it('pivote puis rétablit une image', async () => {
    const stored = await storeUpload(dir, 'r.png', await png())
    await rotateImage(dir, stored.name, stored.thumbnail, 90)
    expect(await sharp(await (await import('node:fs/promises')).readFile(join(dir, stored.name))).metadata()).toMatchObject({ width: 20, height: 40 })
    expect(await restoreImage(dir, stored.name, stored.thumbnail)).toBe(true)
    expect(await sharp(await (await import('node:fs/promises')).readFile(join(dir, stored.name))).metadata()).toMatchObject({ width: 40, height: 20 })
    expect(await restoreImage(dir, stored.name, stored.thumbnail)).toBe(false)
  })
})

describe('configuration', () => {
  const env = { NODE_ENV: 'production', PUBLIC_URL: 'https://site.test/', DATABASE_URL: 'postgres://x', SESSION_SECRET: 'x'.repeat(32) }
  it('exige https en production', () => {
    expect(loadConfig(env)).toMatchObject({ secure: true, PUBLIC_URL: 'https://site.test' })
    expect(() => loadConfig({ ...env, PUBLIC_URL: 'http://site.test' })).toThrow(/https/)
  })
  it("n'active Google et Microsoft que par leur flag, chacun séparément", () => {
    const ids = { GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', MICROSOFT_CLIENT_ID: 'c', MICROSOFT_CLIENT_SECRET: 'd' }
    const active = (extra: Record<string, string>) => [...identityProviders(loadConfig({ ...env, ...extra })).keys()]
    expect(active({})).toEqual([])
    expect(active(ids)).toEqual([])
    expect(active({ ...ids, GOOGLE_LOGIN_ENABLED: 'false', MICROSOFT_LOGIN_ENABLED: '' })).toEqual([])
    expect(active({ ...ids, GOOGLE_LOGIN_ENABLED: 'true' })).toEqual(['google'])
    expect(active({ ...ids, MICROSOFT_LOGIN_ENABLED: 'true' })).toEqual(['microsoft'])
    // When disabled, a half-configured provider does not prevent startup.
    expect(active({ GOOGLE_CLIENT_ID: 'a' })).toEqual([])
    expect(() => active({ MICROSOFT_LOGIN_ENABLED: 'true' })).toThrow(/MICROSOFT_CLIENT_ID/)
    expect(() => active({ ...ids, GOOGLE_LOGIN_ENABLED: 'oui' })).toThrow(/GOOGLE_LOGIN_ENABLED: true or false/)
  })
  it("signale chaque réglage qui empêche l'envoi d'e-mails", () => {
    const smtp = { SMTP_URL: 'smtp://u:secret@smtp.test', MAIL_FROM: 'a@site.test' }
    const warning = (extra: Record<string, string>) => mailWarning(loadConfig({ ...env, ...extra }))
    expect(warning(smtp)).toBeUndefined()
    expect(warning({})).toMatch(/^SMTP_URL and MAIL_FROM missing/)
    expect(warning({ MAIL_FROM: smtp.MAIL_FROM })).toMatch(/^SMTP_URL missing:/)
    expect(warning({ SMTP_URL: smtp.SMTP_URL })).toMatch(/^(?!.*secret)MAIL_FROM missing:/)
  })
  it("n'affiche jamais le secret", () => {
    expect(() => loadConfig({ ...env, GOOGLE_LOGIN_ENABLED: 'true', GOOGLE_CLIENT_ID: 'id-prive' })).toThrow(/^(?!.*id-prive).*GOOGLE_CLIENT_SECRET/s)
    expect(() => loadConfig({ ...env, MICROSOFT_TENANT: 'a/../b' })).toThrow(/MICROSOFT_TENANT/)
    expect(() => loadConfig({ ...env, SESSION_SECRET: 'secret-court' })).toThrow(/^(?!.*secret-court)/s)
  })
})
