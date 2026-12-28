<script setup lang="ts" generic="T extends Placed & { title: string }">
import { nextTick, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { inOrder, isHidden, move, toggleHidden, type Placed } from '../arrangement.ts'

const items = defineModel<T[]>({ required: true })
const { t } = useI18n()
const list = useTemplateRef<HTMLElement>('list')
const dragged = shallowRef<number | null>(null)
const over = shallowRef<number | null>(null)
const announcement = shallowRef('')

const name = (item: T) => item.title || t('common.untitled')

async function go(from: number, to: number, button?: 'up' | 'down') {
  if (to < 0 || to >= items.value.length || from === to) return
  const next = move(items.value, from, to)
  items.value = next
  announcement.value = t('arrangement.moved', { name: name(next[to]!), position: next[to]!.position })
  if (!button) return
  // The button follows the item; once at the edge it is disabled and the other one takes over.
  await nextTick()
  // First row of the item only: its contents have their own buttons.
  const row = list.value?.children[to]?.firstElementChild
  const target = row?.querySelector<HTMLButtonElement>(`[data-move="${button}"]:enabled`) ?? row?.querySelector<HTMLButtonElement>('[data-move]:enabled')
  target?.focus()
}
const replace = (index: number, item: T) => { items.value = inOrder(items.value.map((old, i) => (i === index ? item : old))) }
function setPosition(index: number, event: Event) {
  const input = event.target as HTMLInputElement
  const position = Number(input.value)
  if (input.value === '' || !Number.isInteger(position)) { input.value = String(items.value[index]!.position); return }
  replace(index, { ...items.value[index]!, position })
}

function start(index: number, event: DragEvent) {
  event.stopPropagation()
  dragged.value = index
  event.dataTransfer!.effectAllowed = 'move'
  event.dataTransfer!.setData('text/plain', '')
  event.dataTransfer!.setDragImage((event.target as HTMLElement).closest('li')!, 10, 10)
}
// A list only accepts its own items: hovering over another one bubbles up to the parent list.
function hover(index: number, event: DragEvent) {
  if (dragged.value === null) return
  event.preventDefault()
  event.stopPropagation()
  over.value = index
}
function drop(index: number, event: DragEvent) {
  if (dragged.value === null) return
  event.preventDefault()
  event.stopPropagation()
  void go(dragged.value, index)
  stop()
}
function stop() { dragged.value = null; over.value = null }
</script>

<template>
  <ul ref="list" class="list-unstyled mb-0">
    <li v-for="(item, i) in items" :key="item.id" class="item" :class="{ over: over === i && dragged !== i, faded: dragged === i }" @dragover="hover(i, $event)" @drop="drop(i, $event)">
      <div class="d-flex flex-wrap align-items-center gap-2 p-2">
        <span class="handle" draggable="true" aria-hidden="true" :title="t('arrangement.drag', { name: name(item) })" @dragstart="start(i, $event)" @dragend="stop">⠿</span>
        <input class="form-control form-control-sm position" type="number" step="1" :value="item.position" :aria-label="t('arrangement.position', { name: name(item) })" @change="setPosition(i, $event)">
        <div class="flex-grow-1 admin-min0 admin-cell"><slot name="title" :item="item" :label="name(item)" /> <span v-if="isHidden(item)" class="badge text-bg-secondary">{{ t('common.hidden') }}</span></div>
        <div class="d-flex gap-1">
          <button type="button" class="btn btn-sm btn-outline-secondary" data-move="up" :disabled="i === 0" :aria-label="t('arrangement.up', { name: name(item) })" @click="go(i, i - 1, 'up')">↑</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" data-move="down" :disabled="i === items.length - 1" :aria-label="t('arrangement.down', { name: name(item) })" @click="go(i, i + 1, 'down')">↓</button>
          <button type="button" class="btn btn-sm btn-outline-secondary" :aria-label="t(isHidden(item) ? 'arrangement.showItem' : 'arrangement.hideItem', { name: name(item) })" @click="replace(i, toggleHidden(item))">{{ t(isHidden(item) ? 'arrangement.show' : 'arrangement.hide') }}</button>
        </div>
      </div>
      <slot name="children" :item="item" :index="i" />
    </li>
  </ul>
  <div class="visually-hidden" role="status">{{ announcement }}</div>
</template>

<style scoped>
.item { border: 1px solid var(--bs-border-color); border-radius: .375rem; margin-bottom: .5rem; background: var(--bs-body-bg); }
.over { outline: 2px solid var(--bs-primary); }
.faded { opacity: .5; }
.handle { cursor: grab; padding: 0 .25rem; color: var(--bs-secondary-color); user-select: none; }
.position { width: 5rem; }
</style>
