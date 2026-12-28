import { expect, login, test } from './fixtures.ts'

test('back-office utilisable sur téléphone', async ({ page }) => {
  await login(page, 'redac')
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('link', { name: 'SEO and GEO' }).click()
  await expect(page.getByRole('heading', { name: 'SEO and GEO' })).toBeVisible()
  await expect(page.locator('#menu')).toBeHidden()
  await expect(page.locator('.offcanvas-backdrop')).toHaveCount(0)
  for (const url of ['/admin', '/admin/pages', '/admin/contents', '/admin/contents/1', '/admin/arrangement', '/admin/pages/1/history', '/admin/publishing', '/admin/seo', '/admin/seo/pages/1', '/admin/seo/settings', '/admin/files', '/blog', '/']) {
    await page.goto(url)
    if (url.startsWith('/admin')) await expect(page.locator('h1')).toBeVisible()
    await page.waitForLoadState('networkidle')
    expect([url, await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)]).toEqual([url, 0])
  }
})

test('listes lisibles sur un petit téléphone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await login(page, 'chef')
  for (const url of ['/admin', '/admin/pages', '/admin/contents', '/admin/members', '/admin/seo', '/admin/publishing']) {
    await page.goto(url)
    await expect(page.locator('tbody tr').first()).toBeVisible()
    await page.waitForLoadState('networkidle')
    const found = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      table: Math.max(...[...document.querySelectorAll('.table-responsive')].map((t) => t.scrollWidth - t.clientWidth)),
      // A short list link fits on one line: otherwise its column is squashed.
      cut: [...document.querySelectorAll('tbody a')].filter((a) => a.getClientRects().length > 1).map((a) => a.textContent),
    }))
    expect([url, found]).toEqual([url, { page: 0, table: 0, cut: [] }])
  }
  await page.goto('/admin/pages')
  await expect(page.getByRole('cell', { name: 'Public site' }).first()).toBeVisible()
  // The headers still serve to sort.
  await page.getByRole('button', { name: 'Title' }).click()
  await expect(page.getByRole('columnheader', { name: 'Title' })).toHaveAttribute('aria-sort', 'ascending')
})
