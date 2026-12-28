import { Parser } from 'htmlparser2'

const MAX_ELEMENTS = 50_000
const MAX_DEPTH = 200
const MAX_USE = 2_000

const words = (list: string) => new Set(list.trim().split(/\s+/))
const TAGS = words(`svg g defs symbol use path rect circle ellipse line polyline polygon text tspan textPath image
  linearGradient radialGradient stop clipPath mask pattern marker title desc style switch filter
  feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow
  feFlood feFuncA feFuncB feFuncG feFuncR feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting
  feSpotLight feTile feTurbulence`)
const ATTRIBUTES = words(`id class style version viewBox preserveAspectRatio width height x y x1 y1 x2 y2 cx cy r rx ry fx fy fr dx dy d points transform
  rotate pathLength textLength lengthAdjust startOffset method spacing side offset gradientUnits gradientTransform spreadMethod patternUnits
  patternContentUnits patternTransform clipPathUnits maskUnits maskContentUnits markerUnits markerWidth markerHeight refX refY orient filterUnits
  primitiveUnits in in2 result mode type values tableValues slope intercept amplitude exponent operator k1 k2 k3 k4 order kernelMatrix divisor bias
  targetX targetY edgeMode preserveAlpha surfaceScale diffuseConstant specularConstant specularExponent kernelUnitLength limitingConeAngle
  pointsAtX pointsAtY pointsAtZ azimuth elevation z scale xChannelSelector yChannelSelector stdDeviation radius baseFrequency numOctaves seed
  stitchTiles systemLanguage requiredFeatures role lang aria-label aria-labelledby aria-hidden
  alignment-baseline baseline-shift clip clip-path clip-rule color color-interpolation color-interpolation-filters color-rendering cursor direction
  display dominant-baseline enable-background fill fill-opacity fill-rule filter flood-color flood-opacity font font-family font-size font-size-adjust
  font-stretch font-style font-variant font-weight glyph-orientation-horizontal glyph-orientation-vertical image-rendering isolation letter-spacing
  lighting-color marker marker-end marker-mid marker-start mask mask-type mix-blend-mode opacity overflow paint-order pointer-events shape-rendering
  stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width
  text-anchor text-decoration text-rendering unicode-bidi vector-effect visibility white-space word-spacing writing-mode`)

const LOCAL_REF = /^#[^\s"'<>()]+$/
const RASTER = /^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i

const escape = (value: string) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

/** The only references kept point to an element of the same file: url(#gradient). */
function cleanCss(css: string): string {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, ' ')
    // External font or stylesheet: removed on its own, to keep the rest of the style.
    .replace(/@(?:import|charset|namespace)\b[^;{}]*;?/gi, '').replace(/@font-face\s*\{[^{}]*\}/gi, '')
    .replace(/\burl\(\s*(["']?)([^"')]*)\1\s*\)/gi, (_all, _quote, ref: string) => (LOCAL_REF.test(ref.trim()) ? `url(${ref.trim()})` : 'none'))
  return /\\|<|\/\*|@import|@charset|@namespace|expression|javascript:|image-set|\b(?:src|image)\(|\burl\((?!#)|\/\//i.test(bare) ? '' : bare
}

/**
 * Rewrites an SVG from a list of allowed elements and attributes: no script, no event handler,
 * no HTML content, no external resource. Returns undefined if the file is not a usable SVG.
 */
export function cleanSvg(data: Buffer): string | undefined {
  let source: string
  try { source = new TextDecoder('utf-8', { fatal: true }).decode(data) } catch { return undefined }
  // A simple DOCTYPE disappears in the rewrite; an internal subset can define cascading entities.
  if (/<!ENTITY/i.test(source) || /<!DOCTYPE[^>]*\[/i.test(source)) return undefined

  const out: string[] = []
  const open: ('kept' | 'unwrapped')[] = []
  let skipped = 0
  let count = 0
  let uses = 0
  let style: string | undefined
  let refused = false
  let closed = false

  const parser = new Parser({
    onopentag(rawName, attributes) {
      if (refused) return
      if (++count > MAX_ELEMENTS || open.length + skipped > MAX_DEPTH) { refused = true; return }
      if (skipped) { skipped++; return }
      const name = rawName.replace(/^svg:/, '')
      if (!open.length && (name !== 'svg' || closed)) { refused = true; return }
      if (name === 'a') { open.push('unwrapped'); return }
      if (!TAGS.has(name) || (name === 'use' && ++uses > MAX_USE)) { skipped = 1; return }

      const kept: string[] = open.length ? [] : ['xmlns="http://www.w3.org/2000/svg"', 'xmlns:xlink="http://www.w3.org/1999/xlink"']
      for (const [key, value] of Object.entries(attributes)) {
        if (key === 'href' || key === 'xlink:href') {
          const ref = value.trim()
          if (LOCAL_REF.test(ref) || (name === 'image' && RASTER.test(ref))) kept.push(`${key}="${escape(ref)}"`)
        } else if (key === 'xml:space' && value === 'preserve') kept.push('xml:space="preserve"')
        else if (key === 'style' || /\(/.test(value)) {
          // "(" covers url(…) in fill, filter, mask, etc., and transform, which cleanCss leaves untouched.
          const css = ATTRIBUTES.has(key) ? cleanCss(value) : ''
          if (css) kept.push(`${key}="${escape(css)}"`)
        } else if (ATTRIBUTES.has(key)) kept.push(`${key}="${escape(value)}"`)
      }
      out.push(`<${name}${kept.length ? ` ${kept.join(' ')}` : ''}>`)
      open.push('kept')
      if (name === 'style') style = ''
    },
    ontext(text) {
      if (refused || skipped || !open.length) return
      if (style !== undefined) style += text
      else out.push(escape(text))
    },
    onclosetag(rawName) {
      if (refused) return
      if (skipped) { skipped--; return }
      if (open.pop() !== 'kept') return
      if (style !== undefined) { out.push(escape(cleanCss(style))); style = undefined }
      out.push(`</${rawName.replace(/^svg:/, '')}>`)
      if (!open.length) closed = true
    },
  }, { xmlMode: true, decodeEntities: true })
  parser.end(source)
  return refused || !closed ? undefined : out.join('')
}
