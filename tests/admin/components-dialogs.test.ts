import { describe, expect, it } from 'vitest'
import { h } from 'vue'
import BaseModal from '../../admin/src/components/BaseModal.vue'
import ConfirmDialog from '../../admin/src/components/ConfirmDialog.vue'
import ImagePicker from '../../admin/src/components/ImagePicker.vue'
import NoticeList from '../../admin/src/components/NoticeList.vue'
import { useConfirm } from '../../admin/src/composables/useConfirm.ts'
import { useLibrary } from '../../admin/src/composables/useLibrary.ts'
import { useNotify } from '../../admin/src/composables/useNotify.ts'
import { flushPromises, later, named, noticeTexts, refusal, render, server } from './helpers.ts'

const dialog = () => document.querySelector('[role=dialog]')
const escape = () => dialog()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

describe('BaseModal', () => {
  const modal = (slots = {}) => render(BaseModal, { props: { title: 'Titre' }, slots: { default: 'Texte', ...slots } })
  it('s’ouvre avec son titre et son texte, sans pied inutile', () => {
    const root = modal()
    expect(dialog()!.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dialog()!.getAttribute('aria-labelledby')!)!.textContent).toBe('Titre')
    expect([root.get('.modal-body').text(), root.find('.modal-footer').exists()]).toEqual(['Texte', false])
    expect(modal({ footer: () => h('button', 'Fermer') }).get('.modal-footer').text()).toBe('Fermer')
  })
  it('signale la fermeture par la croix et par la touche Échap', async () => {
    const crossed = modal()
    await named(crossed, 'Close').trigger('click')
    expect(crossed.emitted('close')).toHaveLength(1)
    crossed.unmount()
    const escaped = modal()
    escape()
    expect(escaped.emitted('close')).toHaveLength(1)
  })
  it('rend la page utilisable après son retrait', () => {
    const root = modal()
    expect(document.body.classList.contains('modal-open')).toBe(true)
    root.unmount()
    expect([document.body.classList.contains('modal-open'), document.querySelector('.modal-backdrop')]).toEqual([false, null])
  })
})

describe('ConfirmDialog', () => {
  const ask = async (extra = {}) => {
    const root = render(ConfirmDialog)
    expect(dialog()).toBeNull()
    const answer = useConfirm().confirm({ title: 'Supprimer ?', text: 'Définitif', accept: 'Oui', refuse: 'Non', ...extra })
    await flushPromises()
    return { root, answer }
  }
  it.each([['Oui', true], ['Non', false], ['Close', false]])('répond au bouton « %s »', async (name, expected) => {
    const { root, answer } = await ask()
    await named(root, name).trigger('click')
    expect(await answer).toBe(expected)
    await flushPromises()
    expect(dialog()).toBeNull()
  })
  it('refuse avec la touche Échap', async () => {
    const { answer } = await ask()
    escape()
    expect(await answer).toBe(false)
  })
  it('distingue une action dangereuse et montre son avertissement', async () => {
    const { root } = await ask({ danger: true, warning: 'Ses pages aussi' })
    expect(named(root, 'Oui').classes()).toContain('btn-danger')
    expect(root.get('.alert-warning').text()).toBe('Ses pages aussi')
  })
})

describe('ImagePicker', () => {
  const file = (id: number, label: string, image = true) => ({ id, name: `${id}.png`, label, image, url: `/filesbank/${id}.png`, preview: `/p/${id}` })
  const open = async () => {
    const root = render(ImagePicker)
    const choice = useLibrary().pick()
    await flushPromises()
    return { root, choice }
  }
  it('montre les images et rend celle qui est choisie', async () => {
    server({ 'GET /files': { files: [file(1, 'Phare'), file(2, ''), file(3, 'Notice', false)] } })
    const { root, choice } = await open()
    expect(root.findAll('.modal-body button').map((b) => b.text())).toEqual(['Phare', '2.png'])
    await named(root, '2.png').trigger('click')
    expect((await choice)?.id).toBe(2)
    expect(dialog()).toBeNull()
  })
  it('recharge la liste à chaque ouverture', async () => {
    server({ 'GET /files': { files: [file(1, 'Phare')] } })
    const { root } = await open()
    await named(root, 'Close').trigger('click')
    const answer = later<unknown>()
    server({ 'GET /files': () => answer.promise })
    void useLibrary().pick()
    await flushPromises()
    // Not the old list: it may show a deleted image.
    expect(root.get('.modal-body').text()).toBe('Loading…')
    answer.resolve({ files: [file(1, 'Phare'), file(2, 'Pont')] })
    await flushPromises()
    expect(root.findAll('.modal-body button').map((b) => b.text())).toEqual(['Phare', 'Pont'])
  })
  it('annonce l’attente, puis une bibliothèque vide', async () => {
    const answer = later<unknown>()
    server({ 'GET /files': () => answer.promise })
    const { root } = await open()
    expect(root.get('.modal-body').text()).toBe('Loading…')
    answer.resolve({ files: [] })
    await flushPromises()
    expect(root.get('.modal-body').text()).toBe('No image in the library. Add one in Files.')
  })
  it('se ferme sans choix après une panne', async () => {
    server({ 'GET /files': refusal(500, 'server') })
    const { choice } = await open()
    expect(await choice).toBeNull()
    expect(dialog()).toBeNull()
    expect(noticeTexts()).toEqual([['danger', 'An error occurred. It has been recorded.']])
  })
})

describe('NoticeList', () => {
  it('annonce les succès calmement et les erreurs aussitôt, puis retire celui qu’on ferme', async () => {
    const root = render(NoticeList)
    useNotify().success('Fait')
    useNotify().failure('Panne <b>')
    await flushPromises()
    expect(root.findAll('.alert').map((n) => [n.attributes('role'), n.text()])).toEqual([['status', 'Fait'], ['alert', 'Panne <b>']])
    await root.get('[role=status] button').trigger('click')
    expect(noticeTexts()).toEqual([['danger', 'Panne <b>']])
  })
})
