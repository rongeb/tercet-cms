/** A negative position hides the item; its absolute value keeps its place. */
export interface Placed { id: number; position: number }

const place = (position: number) => Math.abs(position)
const signed = (slot: number, hidden: boolean) => (hidden ? -(slot || 1) : slot)

export const isHidden = (item: Placed) => item.position < 0
export const inOrder = <T extends Placed>(items: readonly T[]): T[] => [...items].sort((a, b) => place(a.position) - place(b.position) || a.id - b.id)

/**
 * Moves an item within an already sorted list. Existing positions are redistributed, not renumbered:
 * on the home page, each number designates a precise slot of the template.
 */
export function move<T extends Placed>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || !items[from] || to < 0 || to >= items.length) return [...items]
  const slots: number[] = []
  for (const { position } of items) slots.push(Math.max(place(position), slots.length ? slots.at(-1)! + 1 : 0))
  const next = [...items]
  next.splice(to, 0, ...next.splice(from, 1))
  return next.map((item, i) => ({ ...item, position: signed(slots[i]!, isHidden(item)) }))
}
export const toggleHidden = <T extends Placed>(item: T): T => ({ ...item, position: isHidden(item) ? place(item.position) : signed(item.position, true) })
