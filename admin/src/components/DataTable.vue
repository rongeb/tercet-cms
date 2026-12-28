<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Row } from '../types.ts'

export interface TableColumn { key: string; label: string; sortable?: boolean }
const { columns, rows, text = (row, key) => String(row[key] ?? ''), filterable = true } = defineProps<{
  columns: TableColumn[]
  rows: Row[]
  /** Displayed text of a cell: this is what gets filtered. */
  text?: (row: Row, key: string) => string
  filterable?: boolean
}>()

const { t, locale } = useI18n()
const filter = shallowRef('')
const sort = shallowRef<{ key: string; down: boolean } | null>(null)

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const filtered = computed(() => {
  const words = plain(filter.value).split(/\s+/).filter(Boolean)
  if (!words.length) return rows
  return rows.filter((row) => { const all = plain(columns.map((c) => text(row, c.key)).join(' ')); return words.every((w) => all.includes(w)) })
})
const visible = computed(() => {
  if (!sort.value) return filtered.value
  const { key, down } = sort.value
  const compare = new Intl.Collator(locale.value, { numeric: true, sensitivity: 'base' }).compare
  // Dates and numbers are compared by their value, not by the displayed text.
  const raw = (row: Row) => (row[key] == null ? '' : typeof row[key] === 'number' ? row[key] : String(row[key]))
  const order = (a: Row, b: Row) => { const [x, y] = [raw(a), raw(b)]; return typeof x === 'number' && typeof y === 'number' ? x - y : compare(String(x), String(y)) }
  return [...filtered.value].sort((a, b) => (down ? order(b, a) : order(a, b)))
})
const toggle = (key: string) => { sort.value = sort.value?.key !== key ? { key, down: false } : sort.value.down ? null : { key, down: true } }
const direction = (key: string) => (sort.value?.key !== key ? 'none' : sort.value.down ? 'descending' : 'ascending')
</script>

<template>
  <div v-if="filterable && rows.length > 5" class="d-flex align-items-center gap-3 mb-2">
    <input v-model="filter" class="form-control form-control-sm filter" type="search" :placeholder="t('common.filter')" :aria-label="t('common.filter')">
    <span class="small text-secondary text-nowrap" role="status">{{ t('common.rows', { n: visible.length }, visible.length) }}</span>
  </div>
  <p v-if="!rows.length">{{ t('common.empty') }}</p>
  <p v-else-if="!visible.length">{{ t('common.noMatch') }}</p>
  <!-- On a phone, each row becomes a card. The roles keep the table announced as such. -->
  <div v-else class="table-responsive">
    <table class="table table-hover align-middle" role="table">
      <thead role="rowgroup"><tr role="row">
        <th v-for="c in columns" :key="c.key" role="columnheader" scope="col" :class="{ fixed: c.sortable === false }" :aria-sort="c.sortable === false ? undefined : direction(c.key)">
          <template v-if="c.sortable === false">{{ c.label }}</template>
          <button v-else type="button" class="sort" :title="t('common.sortBy', { column: c.label })" @click="toggle(c.key)">{{ c.label }}<span aria-hidden="true" class="arrow">{{ { none: '', ascending: '▲', descending: '▼' }[direction(c.key)] }}</span></button>
        </th>
        <th v-if="$slots.actions" role="columnheader" scope="col" class="fixed"><span class="visually-hidden">{{ t('common.actions') }}</span></th>
      </tr></thead>
      <tbody role="rowgroup">
        <tr v-for="row in visible" :key="row.id" role="row">
          <td v-for="c in columns" :key="c.key" role="cell" :data-label="c.label"><slot :name="c.key" :row="row"><slot name="cell" :row="row" :column="c.key"><span class="admin-cell">{{ text(row, c.key) }}</span></slot></slot></td>
          <td v-if="$slots.actions" role="cell" class="actions"><slot name="actions" :row="row" /></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.filter { max-width: 20rem; }
.sort { border: 0; padding: 0; background: none; font: inherit; font-weight: inherit; color: inherit; text-align: left; }
.sort:hover { text-decoration: underline; }
.arrow { display: inline-block; width: 1em; margin-left: .3em; font-size: .7em; }
.actions { text-align: right; white-space: nowrap; }
@media (max-width: 767.98px) {
  table, thead, tbody, td { display: block; }
  thead tr { display: flex; flex-wrap: wrap; column-gap: .75rem; margin-bottom: .5rem; }
  th { border: 0; padding: .25rem 0; }
  th.fixed { display: none; }
  tbody tr { display: block; margin-bottom: .5rem; padding: .5rem .75rem; border: 1px solid var(--bs-border-color); border-radius: .375rem; }
  td { border: 0; padding: .15rem 0; overflow-wrap: anywhere; }
  td[data-label]::before { content: attr(data-label); display: inline-block; min-width: 7rem; margin-right: .5rem; font-size: .875em; color: var(--bs-secondary-color); }
  .actions { margin-top: .25rem; text-align: left; white-space: normal; }
}
</style>
