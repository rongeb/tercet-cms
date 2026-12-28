import { expect, login, test } from './fixtures.ts'

test('voir une modification avant de l’enregistrer', async ({ page }) => {
  await login(page, 'chef2')
  await page.goto('/admin/pages/new')
  // Error: the preview tab closes again and the field is flagged.
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect(page.getByText('This field is required')).toBeVisible()
  await expect(page.getByLabel('Title')).toBeFocused()
  await expect.poll(() => page.context().pages().length).toBe(1)

  await page.getByLabel('Title').fill('Essai d’aperçu')
  const [tab] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Preview' }).click()])
  await expect(tab.getByRole('heading', { level: 1 })).toHaveText('Essai d’aperçu')
  await expect(tab.getByText('ces modifications ne sont pas enregistrées')).toBeVisible()
  expect((await page.request.get('/essai-d-apercu')).status()).toBe(404)

  // Second preview: the same tab is updated, the input stays in place.
  await page.getByLabel('Title').fill('Essai corrigé')
  await page.getByRole('button', { name: 'Preview' }).click()
  await expect(tab.getByRole('heading', { level: 1 })).toHaveText('Essai corrigé')
  expect(page.context().pages()).toHaveLength(2)
  await expect(page.getByLabel('Title')).toHaveValue('Essai corrigé')
  await expect(page).toHaveURL(/\/admin\/pages\/new$/)
})

test('l’aperçu d’un contenu en ligne ne change pas le site', async ({ page }) => {
  await login(page, 'chef2')
  await page.goto('/admin/contents')
  await page.getByRole('row', { name: /Icônes/ }).getByRole('link', { name: /^Edit/ }).click()
  const editor = page.locator('.jodit-wysiwyg')
  await editor.click()
  await page.keyboard.press('Control+End')
  // Typing and clicking in the same instant: the editor, which reports input late, must lose nothing.
  const [tab, sent] = await Promise.all([page.waitForEvent('popup'), page.waitForRequest(/\/admin\/api\/contents\/\d+\/preview$/), page.getByRole('button', { name: 'Preview' }).last().evaluate((button) => {
    for (const letter of ' brouillon-visible') document.execCommand('insertText', false, letter)
    ;(button as HTMLButtonElement).click()
  })])
  expect(sent.postDataJSON().html).toContain('brouillon-visible')
  await expect(tab.locator('main')).toContainText('brouillon-visible')
  expect(await (await page.request.get('/icones')).text()).not.toContain('brouillon-visible')
})
