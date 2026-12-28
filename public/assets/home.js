'use strict'
// Home page. Without JavaScript, the first slide, the whole gallery and the links still work.
const holder = document.getElementById('carousel')
const pause = document.getElementById('carousel-pause')
if (holder && pause) {
  // `ride` and `pause` are off: otherwise Bootstrap would start moving again after the visitor has asked it to stop.
  const carousel = new bootstrap.Carousel(holder, { interval: 6000, ride: false, pause: false })
  const run = (moving) => {
    if (moving) carousel.cycle()
    else carousel.pause()
    pause.textContent = moving ? 'Arrêter le défilement' : 'Lancer le défilement'
    pause.dataset.moving = String(moving)
  }
  run(!matchMedia('(prefers-reduced-motion: reduce)').matches)
  pause.addEventListener('click', () => run(pause.dataset.moving !== 'true'))
  pause.hidden = false
}

// Small screens: following a link closes the menu.
const menu = document.getElementById('menu')
menu?.addEventListener('click', (event) => {
  if (event.target.closest('a') && menu.classList.contains('show')) bootstrap.Collapse.getOrCreateInstance(menu).hide()
})

const filters = document.getElementById('gallery-filters')
if (filters) {
  filters.hidden = false
  filters.addEventListener('click', (event) => {
    const chosen = event.target.closest('button')
    if (!chosen) return
    for (const button of filters.querySelectorAll('button')) button.setAttribute('aria-pressed', String(button === chosen))
    for (const item of document.querySelectorAll('.home-gallery [data-category]')) item.hidden = chosen.value !== '' && item.dataset.category !== chosen.value
  })
}

// Native dialogs: the browser handles the focus and the Escape key.
for (const dialog of document.querySelectorAll('.home-dialog')) {
  dialog.addEventListener('click', (event) => { if (event.target === dialog || event.target.closest('[data-close]')) dialog.close() })
}
const viewer = document.getElementById('viewer')
for (const link of document.querySelectorAll('.home-gallery a')) {
  link.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey) return
    event.preventDefault()
    const image = viewer.querySelector('img')
    image.src = link.href
    image.alt = link.querySelector('img').alt
    viewer.querySelector('h2').textContent = image.alt
    viewer.showModal()
  })
}
document.getElementById('legal-open')?.addEventListener('click', () => document.getElementById('legal').showModal())
