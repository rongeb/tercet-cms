import { readonly, shallowRef } from 'vue'

export interface Question { title: string; text?: string; warning?: string; accept: string; refuse: string; danger?: boolean }
const question = shallowRef<Question | null>(null)
let answer: ((accepted: boolean) => void) | undefined

/** Only one question at a time; ConfirmDialog displays it. */
export const useConfirm = () => ({
  question: readonly(question),
  confirm(next: Question): Promise<boolean> {
    answer?.(false)
    question.value = next
    return new Promise((resolve) => { answer = resolve })
  },
  reply(accepted: boolean) {
    answer?.(accepted)
    answer = undefined
    question.value = null
  },
})
