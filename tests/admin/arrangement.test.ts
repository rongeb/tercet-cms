import { describe, expect, it } from 'vitest'
import { inOrder, move, toggleHidden } from '../../admin/src/arrangement.ts'

const list = (...positions: number[]) => positions.map((position, i) => ({ id: i + 1, position }))
const show = (items: { id: number; position: number }[]) => items.map((i) => `${i.id}:${i.position}`).join(' ')

describe('disposition', () => {
  it('redistribue les positions existantes, sans combler les trous', () => {
    expect(show(move(list(1, 3, 7), 0, 2))).toBe('2:1 3:3 1:7')
    expect(show(move(list(1, 3, 7), 2, 0))).toBe('3:1 1:3 2:7')
  })
  it('départage des positions identiques', () => expect(show(move(list(1, 1, 1), 2, 0))).toBe('3:1 1:2 2:3'))
  it('garde un élément masqué à sa place', () => {
    expect(show(inOrder(list(3, -2, 1)))).toBe('3:1 2:-2 1:3')
    expect(show(move(list(0, -2), 1, 0))).toBe('2:-1 1:2')
  })
  it('masque puis réaffiche', () => {
    expect(toggleHidden({ id: 1, position: 4 }).position).toBe(-4)
    expect(toggleHidden({ id: 1, position: -4 }).position).toBe(4)
    expect(toggleHidden({ id: 1, position: 0 }).position).toBe(-1)
  })
  it('ignore un déplacement impossible', () => expect(show(move(list(1, 2), 0, 5))).toBe('1:1 2:2'))
})
