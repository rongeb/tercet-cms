/** Parts of Bootstrap imported one by one, shipped without types. */
declare module 'bootstrap/js/dist/modal' {
  export default class Modal { constructor(element: Element); show(): void; hide(): void; dispose(): void }
}
declare module 'bootstrap/js/dist/offcanvas' {
  export default class Offcanvas { static getInstance(element: Element): Offcanvas | null; hide(): void }
}
// This file contains every language; its types are those of the package.
declare module 'jodit/es2021/jodit.min.js' { export { Jodit } from 'jodit' }
