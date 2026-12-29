import { expect, login, test } from './fixtures.ts'

test('reprendre un article dans une autre page, puis le personnaliser', async ({ page }) => {
  await login(page, 'chef2')
  await page.goto('/admin/contents')
  await page.getByRole('link', { name: 'Edit Article repris' }).click()
  await page.getByRole('link', { name: 'Reuse on another page' }).click()
  const editor = page.locator('.jodit-wysiwyg')
  await expect(editor).toContainText('Le texte original')
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Article repris')
  await expect(page.getByText(/\/sources#content-\d+/)).toBeVisible()

  // Nothing has been typed: changing the original copies without asking.
  const source = page.getByLabel('Linked content')
  const option = (name: string) => page.getByRole('option', { name: `Sources › Section 1 › ${name}`, exact: true }).getAttribute('value')
  const original = (await option('Article repris'))!
  await source.selectOption((await option('Second article'))!)
  await expect(editor).toContainText('Autre texte')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // After some input, the person chooses to keep their text or to replace it.
  await page.getByLabel('Title', { exact: true }).fill('Mon raccourci')
  await source.selectOption(original)
  await page.getByRole('dialog').getByRole('button', { name: 'Keep my text' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mon raccourci')
  await expect(editor).toContainText('Autre texte')
  await source.selectOption((await option('Second article'))!)
  await page.getByRole('dialog').getByRole('button', { name: 'Replace' }).click()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Second article')
  await page.getByLabel('Title', { exact: true }).fill('Mon raccourci')

  await page.getByLabel('Section', { exact: true }).selectOption({ label: 'Reprise › Section 1' })
  await page.getByLabel('Position').fill('2')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(page.getByText('Draft saved.')).toBeVisible()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Mon raccourci')
  await page.goto('/admin/publishing')
  await page.getByRole('button', { name: 'Publish Reprise', exact: true }).click()
  await expect(page.getByText('Now online: Reprise')).toBeVisible()
  await page.goto('/reprise')
  await expect(page.getByText('Autre texte')).toBeVisible()
  await page.getByRole('link', { name: 'Mon raccourci' }).click()
  await expect(page).toHaveURL(/\/sources#content-\d+$/)
  await expect(page.getByRole('heading', { name: 'Second article' })).toBeVisible()
})
