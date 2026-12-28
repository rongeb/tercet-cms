import sanitizeHtml from 'sanitize-html'

const VIDEO_HOSTS = ['www.youtube-nocookie.com', 'www.youtube.com', 'player.vimeo.com', 'www.openstreetmap.org']
export const FRAME_SOURCES = VIDEO_HOSTS.map((host) => `https://${host}`)

const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'span', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main',
    'figure', 'figcaption', 'blockquote', 'q', 'cite', 'pre', 'code', 'kbd', 'br', 'hr', 'a', 'button', 'img', 'picture', 'source',
    'video', 'audio', 'track', 'iframe', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'caption', 'colgroup', 'col', 'thead',
    'tbody', 'tfoot', 'tr', 'th', 'td', 'strong', 'b', 'em', 'i', 'u', 's', 'small', 'sub', 'sup', 'mark', 'abbr', 'time',
    'address', 'del', 'ins', 'details', 'summary',
  ],
  allowedAttributes: {
    '*': ['class', 'id', 'title', 'lang', 'dir', 'role', 'style', 'aria-*', 'data-*'],
    a: ['href', 'target', 'rel', 'download', 'name'],
    img: ['src', 'srcset', 'sizes', 'alt', 'width', 'height', 'loading', 'decoding'],
    source: ['src', 'srcset', 'type', 'media', 'sizes'], track: ['src', 'kind', 'srclang', 'label'],
    video: ['src', 'poster', 'controls', 'loop', 'muted', 'playsinline', 'preload', 'width', 'height'],
    audio: ['src', 'controls', 'loop', 'preload'],
    iframe: ['src', 'width', 'height', 'allowfullscreen', 'loading'],
    th: ['colspan', 'rowspan', 'scope'], td: ['colspan', 'rowspan'], col: ['span'],
    time: ['datetime'], blockquote: ['cite'], button: ['type'], ol: ['start', 'type'],
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesAppliedToAttributes: ['href', 'src', 'cite', 'poster'],
  allowProtocolRelative: false,
  allowedIframeHostnames: VIDEO_HOSTS,
  transformTags: {
    a: (tagName, attribs) => ({
      tagName,
      attribs: attribs.target === '_blank' ? { ...attribs, rel: 'noopener noreferrer' } : attribs,
    }),
    // A button without a type would submit the form around it.
    button: (tagName, attribs) => ({ tagName, attribs: { ...attribs, type: 'button' } }),
  },
}

/** Rich content of the back office: keeps the layout, removes everything that can run code. */
export const cleanHtml = (html: string) => sanitizeHtml(html, OPTIONS)

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
/** Plain text: removes the tags and decodes the entities. The result must be escaped on display. */
export function toText(html: string): string {
  const spaced = html.replace(/<(?:br|\/p|\/div|\/li|\/h\d|\/td|\/section)\b[^>]*>/gi, ' $& ')
  return sanitizeHtml(spaced, { allowedTags: [], allowedAttributes: {} })
    .replace(/&(?:amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e] ?? e)
    .replace(/[\s\u00a0]+/g, ' ').trim()
}
