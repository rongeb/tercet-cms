'use strict'
// OpenStreetMap maps: the points come from the data-points attribute.
for (const holder of document.querySelectorAll('[data-points]')) {
  const points = JSON.parse(holder.dataset.points || '[]') || []
  if (!points.length || !window.L) continue
  const map = L.map(holder, { scrollWheelZoom: false })
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(map)
  const icon = L.icon({ iconUrl: '/vendor/leaflet/images/marker-icon.png', iconRetinaUrl: '/vendor/leaflet/images/marker-icon-2x.png', shadowUrl: '/vendor/leaflet/images/marker-shadow.png', iconSize: [25, 41], iconAnchor: [12, 41], popupAnchor: [1, -34] })
  const positions = points.map((p) => [Number(p.latitude), Number(p.longitude)])
  points.forEach((p, i) => {
    const label = document.createElement('span')
    label.textContent = p.description // text, never interpreted as HTML
    const marker = L.marker(positions[i], { icon, alt: p.description }).addTo(map)
    if (p.description) marker.bindPopup(label)
  })
  if (positions.length > 1) map.fitBounds(positions, { padding: [30, 30], maxZoom: 15 })
  else map.setView(positions[0], 13)
}
