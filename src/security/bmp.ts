import { decode } from 'bmp-ts'

const MAX_PIXELS = 25_000_000

/** Decodes a BMP into RGBA pixels. The announced dimensions are checked before any memory allocation. */
export function decodeBmp(data: Buffer): { data: Buffer; width: number; height: number } | undefined {
  if (data.length < 26 || data.toString('latin1', 0, 2) !== 'BM') return undefined
  const old = data.readUInt32LE(14) === 12
  const width = old ? data.readUInt16LE(18) : data.readInt32LE(18)
  const height = Math.abs(old ? data.readUInt16LE(20) : data.readInt32LE(22))
  if (width < 1 || height < 1 || width * height > MAX_PIXELS) return undefined

  const image = decode(data)
  if (image.width !== width || Math.abs(image.height) !== height || image.data.length < width * height * 4) return undefined
  const pixels = Buffer.from(image.data.subarray(0, width * height * 4))
  // The decoder returns ABGR. The alpha byte is often left at zero: the image would then be invisible.
  const deep = image.bitPP === 16 || image.bitPP === 32
  let visible = false
  for (let i = 0; deep && !visible && i < pixels.length; i += 4) visible = pixels[i] !== 0
  for (let i = 0; i < pixels.length; i += 4) {
    const [a, b, g, r] = [pixels[i]!, pixels[i + 1]!, pixels[i + 2]!, pixels[i + 3]!]
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = visible ? a : 255
  }
  return { data: pixels, width, height }
}
