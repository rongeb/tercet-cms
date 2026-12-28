import { describe, expect, it } from 'vitest'
import { h, nextTick } from 'vue'
import DataTable from '../../admin/src/components/DataTable.vue'
import CheckList from '../../admin/src/components/CheckList.vue'
import LoadState from '../../admin/src/components/LoadState.vue'
import PageHeader from '../../admin/src/components/PageHeader.vue'
import PageState from '../../admin/src/components/PageState.vue'
import ScoreBadge from '../../admin/src/components/ScoreBadge.vue'
import SortableList from '../../admin/src/components/SortableList.vue'
import { applyLocale, i18n } from '../../admin/src/i18n.ts'
import type { Row } from '../../admin/src/types.ts'
import { named, render } from './helpers.ts'

describe('DataTable', () => {
  const rows = ['Été', 'Hiver', 'Automne', 'Printemps', 'Page 10', 'Page 9'].map((title, id) => ({ id, title }))
  const columns = [{ key: 'title', label: 'Titre' }]
  const table = (props: Row = {}, slots = {}) => render(DataTable, { props: { columns, rows, ...props }, slots })
  const cells = (root: ReturnType<typeof table>) => root.findAll('tbody td').map((c) => c.text())

  it('filtre sans tenir compte des accents', async () => {
    const root = table()
    await root.get('input').setValue('ete')
    expect(cells(root)).toEqual(['Été'])
    expect(root.get('[role=status]').text()).toBe('1 item')
    await root.get('input').setValue('xyz')
    expect(root.text()).toContain('No row matches')
  })
  it('cherche chaque mot dans le texte affiché de toutes les colonnes', async () => {
    const root = table({ columns: [...columns, { key: 'state', label: 'État' }], text: (row: Row, key: string) => (key === 'state' ? (row.id < 2 ? 'En ligne' : 'Brouillon') : row[key]) })
    await root.get('input').setValue('ligne  HIV')
    expect(cells(root)).toEqual(['Hiver', 'En ligne'])
  })
  it('trie dans les deux sens, nombres compris, puis revient à l’ordre d’origine', async () => {
    const root = table()
    await root.get('th button').trigger('click')
    expect(cells(root)).toEqual(['Automne', 'Été', 'Hiver', 'Page 9', 'Page 10', 'Printemps'])
    expect(root.get('th').attributes('aria-sort')).toBe('ascending')
    await root.get('th button').trigger('click')
    expect(cells(root)[0]).toBe('Printemps')
    expect(root.get('th').attributes('aria-sort')).toBe('descending')
    await root.get('th button').trigger('click')
    expect(cells(root)[0]).toBe('Été')
  })
  it('trie les nombres par leur valeur, pas par le texte affiché', async () => {
    const root = table({ rows: [{ id: 1, title: 900 }, { id: 2, title: 1200 }, { id: 3, title: -5 }, { id: 4, title: -20 }], text: (row: Row) => `${row.title} octets` })
    await root.get('th button').trigger('click')
    expect(cells(root)).toEqual(['-20 octets', '-5 octets', '900 octets', '1200 octets'])
  })
  it('n’offre le tri et le filtre que s’ils servent', () => {
    const root = table({ rows: rows.slice(0, 5), columns: [{ key: 'title', label: 'Titre', sortable: false }] })
    expect([root.find('input').exists(), root.find('th button').exists(), root.get('th').attributes('aria-sort')]).toEqual([false, false, undefined])
    expect(table({ filterable: false }).find('input').exists()).toBe(false)
  })
  it('annonce une liste vide', () => {
    const root = table({ rows: [] })
    expect(root.text()).toBe('Nothing here yet.')
  })
  it('remplit les emplacements d’une cellule et des actions avec la bonne ligne', () => {
    const root = table({ rows: rows.slice(0, 2) }, { title: ({ row }: { row: Row }) => h('b', `#${row.id}`), actions: ({ row }: { row: Row }) => h('button', `Ouvrir ${row.title}`) })
    expect(cells(root)).toEqual(['#0', 'Ouvrir Été', '#1', 'Ouvrir Hiver'])
    expect(root.findAll('th').map((c) => c.text())).toEqual(['Titre', 'Actions'])
  })
})

describe('CheckList', () => {
  const checks = [
    { area: 'seo', status: 'ok', weight: 9, code: 'indexable' },
    { area: 'seo', status: 'warn', weight: 9, code: 'title' },
    { area: 'seo', status: 'fail', weight: 1, code: 'description' },
    { area: 'seo', status: 'fail', weight: 2, code: 'filesMissing', params: { n: 2, list: 'a.jpg, <b>.jpg' } },
  ]
  it('change de langue sans rechargement et accorde les nombres', async () => {
    const root = render(CheckList, { props: { checks } })
    expect(root.get('strong').text()).toBe('2 missing files')
    applyLocale('fr')
    await nextTick()
    expect(root.get('strong').text()).toBe('2 fichiers introuvables')
    expect(root.text()).toContain('<b>.jpg')
    expect(document.documentElement.lang).toBe('fr')
    expect(i18n.global.t('search.count', { n: 0 }, 0)).toBe('0 résultat')
    expect(i18n.global.t('search.count', { n: 2 }, 2)).toBe('2 résultats')
  })
  it('place d’abord ce qui est à corriger, le plus important en tête, sans conseil pour ce qui va bien', () => {
    const items = render(CheckList, { props: { checks } }).findAll('li')
    expect(items.map((li) => li.get('span').text())).toEqual(['To fix', 'To fix', 'To improve', 'Good'])
    expect(items[0]!.text()).toContain('2 missing files')
    expect(items.map((li) => li.findAll('.admin-cell').length)).toEqual([1, 1, 1, 0])
  })
})

describe('SortableList', () => {
  const list = (...items: [title: string, position: number][]) => render(SortableList, {
    props: { modelValue: items.map(([title, position], i) => ({ id: i + 1, title, position })) },
    slots: { title: ({ label }: { label: string }) => label },
  })
  const shown = (root: ReturnType<typeof list>) => (root.props('modelValue' as never) as unknown as { title: string; position: number }[]).map((i) => `${i.title}:${i.position}`).join(' ')
  const drag = { dataTransfer: { setData() {}, setDragImage() {} } }

  it('déplace au clavier et l’annonce', async () => {
    const root = list(['A', 1], ['', 4])
    await named(root, 'Move A down').trigger('click')
    expect(shown(root)).toBe(':1 A:4')
    expect(root.get('[role=status]').text()).toBe('A: position 4')
    expect(root.get('li').text()).toContain('Untitled')
  })
  // The focus that follows the moved item is checked by tests/e2e/admin.spec.ts: happy-dom does not know the ":enabled" selector.
  it('désactive les déplacements impossibles', () => {
    const root = list(['A', 1], ['B', 2])
    expect(['Move A up', 'Move A down', 'Move B up', 'Move B down'].map((n) => named(root, n).attributes('disabled') !== undefined)).toEqual([true, false, false, true])
  })
  it('déplace à la souris', async () => {
    const root = list(['A', 1], ['B', 2], ['C', 3])
    await root.findAll('[draggable]')[2]!.trigger('dragstart', drag)
    await root.findAll('li')[0]!.trigger('dragover')
    await root.findAll('li')[0]!.trigger('drop')
    expect(shown(root)).toBe('C:1 A:2 B:3')
  })
  it('refuse ce qui vient d’une autre liste', async () => {
    const root = list(['A', 1], ['B', 2])
    await root.findAll('li')[1]!.trigger('dragover')
    await root.findAll('li')[1]!.trigger('drop')
    expect(shown(root)).toBe('A:1 B:2')
  })
  it('masque puis réaffiche', async () => {
    const root = list(['A', 1], ['B', 2])
    await named(root, 'Hide A').trigger('click')
    expect(shown(root)).toContain('A:-1')
    expect(root.findAll('.badge').map((b) => b.text())).toEqual(['Hidden'])
    await named(root, 'Show A').trigger('click')
    expect([shown(root), root.find('.badge').exists()]).toEqual(['A:1 B:2', false])
  })
  it('accepte une position saisie et rétablit l’ancienne si elle n’est pas un entier', async () => {
    const root = list(['A', 1], ['B', 2])
    const position = () => root.get('[aria-label="Position of A"]')
    for (const wrong of ['', '1.5']) {
      await position().setValue(wrong)
      expect([shown(root), (position().element as HTMLInputElement).value]).toEqual(['A:1 B:2', '1'])
    }
    await position().setValue('9')
    expect(shown(root)).toBe('B:2 A:9')
  })
})

describe('LoadState', () => {
  const state = (ready: boolean, error: string) => render(LoadState, { props: { ready, error }, slots: { default: 'Contenu' } })
  it('montre l’attente, puis le contenu', async () => {
    const root = state(false, '')
    expect(root.text()).toBe('Loading…')
    await root.setProps({ ready: true })
    expect(root.text()).toBe('Contenu')
  })
  it('propose de réessayer après une panne', async () => {
    const root = state(false, 'Panne')
    expect(root.get('[role=alert]').text()).toContain('Panne')
    expect(root.text()).not.toContain('Loading')
    await named(root, 'Try again').trigger('click')
    expect(root.emitted('retry')).toHaveLength(1)
  })
  it('garde le contenu déjà chargé si une mise à jour échoue', () => {
    const text = state(true, 'Panne').text()
    expect(text).toContain('Panne')
    expect(text).toContain('Contenu')
  })
})

describe('affichage simple', () => {
  it('PageHeader ne réserve de place qu’à ce qui existe', () => {
    const full = render(PageHeader, { props: { title: 'Pages', intro: 'Aide' }, slots: { default: () => h('button', 'Ajouter') } })
    expect([full.get('h1').text(), full.get('p').text(), full.get('button').text()]).toEqual(['Pages', 'Aide', 'Ajouter'])
    const bare = render(PageHeader, { props: { title: 'Pages' } })
    expect([bare.text(), bare.find('p').exists()]).toEqual(['Pages', false])
  })
  it.each([['draft', 1, ['Not published']], ['live', 0, ['Published']], ['changed', -1, ['Changes to publish', 'negative position: hidden']]])('PageState nomme l’état %s en position %i', (state, position, expected) => {
    expect(render(PageState, { props: { page: { state, position } } }).findAll('span').map((s) => s.text())).toEqual(expected)
  })
  it.each([[100, 'ok'], [80, 'ok'], [79, 'warn'], [50, 'warn'], [49, 'fail'], [0, 'fail']])('ScoreBadge classe la note %i en « %s » et l’annonce', (value, level) => {
    const badge = render(ScoreBadge, { props: { area: 'SEO', value } }).get('[role=img]')
    expect(badge.classes()).toContain(level)
    expect(badge.attributes('aria-label')).toBe(`SEO: ${value} out of 100`)
  })
})
