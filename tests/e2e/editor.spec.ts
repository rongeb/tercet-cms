import { expect, login, test } from './fixtures.ts'

const parse = `(html) => {
  const { body } = new DOMParser().parseFromString(html, 'text/html')
  return { text: body.textContent.replace(/[\\s\\u200b\\ufeff§]+/g, ''),
    elements: [...body.querySelectorAll('*')].map((e) => [e.tagName, ...[...e.attributes].map((a) => a.name + '=' + a.value.replace(/\\s+/g, '').replace(/;$/, '')).sort()].join('|')) }
}`

test('l’éditeur rend intact chaque contenu fourni', async ({ page }) => {
  test.setTimeout(90_000)
  // The images provided are not copied for this test.
  await page.route('**/filesbank/**', (route) => route.fulfill({ status: 204 }))
  await login(page, 'chef2')
  const list = await (await page.request.get('/admin/api/contents')).json()
  const ids = list.rows.filter((r: { page: string }) => r.page === 'Contenus fournis').map((r: { id: number }) => r.id)
  expect(ids.length).toBeGreaterThan(10)
  for (const id of ids) {
    await page.goto(`/admin/contents/${id}`)
    const editor = page.locator('.jodit-wysiwyg')
    await expect(editor).toBeVisible()
    const before = (await (await page.request.get(`/admin/api/contents/${id}`)).json()).values.html
    // A real change: without it, the interface would send back the original HTML without going through the editor.
    await editor.focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('§')
    const sent = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith(`/contents/${id}`))
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const after = (await sent).postDataJSON().html
    expect(after).toContain('§')
    const [a, b] = await page.evaluate(`[${JSON.stringify(before)}, ${JSON.stringify(after)}].map(${parse})`) as { text: string; elements: string[] }[]
    expect.soft(b!.text, `texte du contenu ${id}`).toBe(a!.text)
    const lost = a!.elements.filter((e) => { const i = b!.elements.indexOf(e); if (i >= 0) b!.elements.splice(i, 1); return i < 0 })
    expect.soft(lost, `éléments perdus du contenu ${id}`).toEqual([])
    await expect(page.getByText('Draft saved.').first()).toBeVisible()
  }
})
