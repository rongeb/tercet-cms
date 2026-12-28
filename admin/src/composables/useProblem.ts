import { useRoute } from 'vue-router'
import { useMessage } from './useMessage.ts'

/** Refusal on return from Google or Microsoft ("?problem=identity.unknown"). Only our own messages can be displayed. */
export function useProblem(): string {
  const { text } = useMessage()
  const code = useRoute().query.problem
  return typeof code === 'string' && /^identity\.\w+$/.test(code) ? text({ code }) : ''
}
