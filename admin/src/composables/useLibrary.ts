import { shallowRef } from 'vue'
import { api } from '../api.ts'
import type { LibraryFile } from '../types.ts'

type Choose = (file: LibraryFile | null) => void
const open = shallowRef(false)
let choose: Choose | undefined

/** Choice of an image from the library, in a single window (ImagePicker) shared by the fields and the editor. */
export const useLibrary = () => ({
  open,
  pick(): Promise<LibraryFile | null> {
    choose?.(null)
    open.value = true
    return new Promise((resolve) => { choose = resolve })
  },
  finish(file: LibraryFile | null) {
    open.value = false
    choose?.(file)
    choose = undefined
  },
  images: () => api.get<{ files: LibraryFile[] }>('/files').then(({ files }) => files.filter((f) => f.image)),
})
