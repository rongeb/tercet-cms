import { expect, login, test } from './fixtures.ts'

test('le bouton Retour ne perd pas une disposition modifiée', async ({ page }) => {
  await login(page)
  await page.getByRole('navigation', { name: 'Back-office menu' }).getByRole('link', { name: 'Page layout' }).click()
  const pages = page.locator('main select')
  await expect(pages).toBeVisible()
  await pages.selectOption({ label: (await pages.locator('option').allInnerTexts()).find((t) => t.includes('Blog'))! })
  await expect(page).toHaveURL(/page=\d+/)
  const blog = page.url()
  const position = page.locator('main input[type=number]').first()
  await position.fill('77')
  await position.press('Tab')
  await page.goBack()
  const question = page.getByRole('dialog', { name: 'Leave without saving?' })
  await question.getByRole('button', { name: 'Stay on the page' }).click()
  await expect(question).toBeHidden()
  await expect(page).toHaveURL(blog)
  await expect(page.locator('main input[type=number]').first()).toHaveValue('77')
  // Same question from the list; when staying, it still shows the right page.
  const current = await pages.inputValue()
  await pages.selectOption({ index: 0 })
  await question.getByRole('button', { name: 'Stay on the page' }).click()
  await expect(pages).toHaveValue(current)
  await page.goBack()
  await question.getByRole('button', { name: 'Leave' }).click()
  await expect(page).not.toHaveURL(blog)
})

test('un écran absent après une mise à jour recharge la page une fois, puis l’explique', async ({ page, problems }) => {
  await login(page)
  let loads = 0
  page.on('framenavigated', () => { loads++ })
  let missing = 1
  await page.route('**/admin-assets/files/FilesView*', (route) => (missing-- > 0 ? route.fulfill({ status: 404 }) : route.continue()))
  await page.getByRole('link', { name: 'Files', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeVisible()
  await expect(page).toHaveURL(/\/admin\/files$/)
  // The file is still missing: no endless reload.
  missing = Infinity
  loads = 0
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('This screen could not be loaded')
  const settled = loads
  await page.waitForTimeout(1_000)
  expect(loads).toBe(settled)
  missing = 0
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeVisible()
  problems.length = 0
})

test('API en panne au premier affichage : message, puis nouvel essai', async ({ page, problems }) => {
  await login(page)
  await page.route('**/admin/api/session', (route) => route.fulfill({ status: 503, body: '{}' }))
  await page.goto('/admin/files')
  await expect(page.getByRole('alert')).toContainText('The server is not responding')
  await page.unroute('**/admin/api/session')
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByRole('heading', { name: 'Files', exact: true })).toBeVisible()
  problems.length = 0
})
