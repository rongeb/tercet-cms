import { test as base, expect, type Browser, type Page } from '@playwright/test'

export const PASSWORD = 'cheval agrafe correct pile'
/** Fails if the page shows a dialog box, a JavaScript error or a CSP violation. */
export const test = base.extend<{ problems: string[] }>({
  problems: [async ({ page }, use) => {
    const problems: string[] = []
    await page.route((url) => url.hostname !== 'localhost', (route) => route.fulfill({ status: 204 }))
    page.on('pageerror', (e) => problems.push(`erreur : ${e.message}`))
    page.on('console', (m) => { if (m.type() === 'error' && !/status of (401|422)/.test(m.text())) problems.push(`console : ${m.text()}`) })
    page.on('dialog', (d) => { problems.push(`dialogue : ${d.message()}`); void d.dismiss() })
    await use(problems)
    expect(problems).toEqual([])
  }, { auto: true }],
})
export { expect }
/** The back office is in English until someone chooses another language. */
export async function login(page: Page, username = 'chef') {
  await page.goto('/admin/login')
  await page.getByLabel('Username').fill(username)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('button', { name: 'Log out' })).toBeVisible()
}

/** An administrator puts the page online, in another session. */
export async function publishAsAdmin(browser: Browser, title: string) {
  const context = await browser.newContext()
  const page = await context.newPage()
  await login(page, 'chef2')
  await page.goto('/admin/publishing')
  await page.getByRole('button', { name: `Publish ${title}`, exact: true }).click()
  await expect(page.getByText(`Now online: ${title}`)).toBeVisible()
  await context.close()
}
