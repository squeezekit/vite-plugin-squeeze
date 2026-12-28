import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { digest } from '@squeezekit/core'
import { inspectTexture, type Size } from '@squeezekit/core/textures'
import sharp from 'sharp'
import { pack } from './pack.ts'
import { unusualPng } from './png.ts'

/** Why an image cannot be in an atlas. */
export class LeftOut extends Error {}

export interface ImageFile {
  file: string
  /** The path in the folder, which is also the name of the sprite. */
  name: string
}

const USABLE = /\.(?:png|jpe?g|webp|avif)$/i
const OTHER_IMAGES = /\.(?:svg|gif|bmp|tiff?|ico|jxl|heic|ktx2?|basis|dds|tga|psd)$/i

export const isImage = (file: string): boolean => USABLE.test(file) || OTHER_IMAGES.test(file)

const byName = (a: { name: string }, b: { name: string }): number => (a.name < b.name ? -1 : 1)

/**
 * The images in a folder and in the folders inside of it. File systems have different orders, and
 * different forms of the same letter.
 */
export async function imagesIn(folder: string): Promise<{ images: ImageFile[]; others: ImageFile[] }> {
  const images: ImageFile[] = []
  const others: ImageFile[] = []
  const visit = async (dir: string, prefix: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true })
    await Promise.all(
      entries.map(async (entry) => {
        // Such as `.DS_Store`, and the `._hero.png` that macOS writes on other disks.
        if (entry.name.startsWith('.')) return
        const file = path.join(dir, entry.name)
        const name = `${prefix}${entry.name.normalize()}`
        if (entry.isDirectory()) return visit(file, `${name}/`)
        const isFile = entry.isFile() || (entry.isSymbolicLink() && (await stat(file)).isFile())
        if (isFile && USABLE.test(name)) images.push({ file, name })
        else if (isFile && OTHER_IMAGES.test(name)) others.push({ file, name })
      }),
    )
  }
  await visit(folder, '')
  return { images: images.toSorted(byName), others: others.toSorted(byName) }
}

export function reasonFor({ name }: ImageFile): string {
  if (/\.svg$/i.test(name))
    return 'an SVG file has no size in pixels. Save it as a PNG file in the size of your game'
  if (/\.gif$/i.test(name)) return 'GIF files are mostly animated. Save each picture as a PNG file'
  return 'it has to be a PNG, JPEG, WebP or AVIF file'
}

/**
 * Each sprite has at least two of its own pixels around it. A graphics card mixes neighbors when
 * it scales, and so do WebP and AVIF.
 */
const BORDER = 2
/**
 * Sprites start and end where the blocks of 4 x 4 pixels do that WebP, AVIF and KTX2 work with.
 * It also keeps sprites apart when a texture is shown at a half or a quarter of its size.
 */
export const STEP = 4

/** A picture with red, green, blue and opacity. */
interface Picture extends Size {
  data: Uint8Array
}

/** What is left of an image without its transparent edges, and its size before that. */
export interface Sprite {
  name: string
  /** The visible part. */
  part: Size
  /** Where the visible part was in the image. */
  left: number
  top: number
  /** The whole image. */
  source: Size
  /** The visible part with its border. */
  cell: Picture
  /** The same for sprites that look the same. */
  key: string
}

/** Reads the pixels as a browser shows them. */
async function decode(input: Uint8Array): Promise<Picture> {
  const info = await inspectTexture(input)
  if (!info) throw new Error('this is not an image that sharp can read')
  if (info.animated) throw new LeftOut('it is animated')
  const unusual = unusualPng(input)
  if (unusual) throw new LeftOut(unusual)
  const image = sharp(input, { ignoreIcc: !info.profile, limitInputPixels: false })
  if (info.turned) image.autoOrient()
  const { data, info: size } = await image
    .toColourspace('srgb')
    .ensureAlpha()
    .raw({ depth: 'uchar' })
    .toBuffer({ resolveWithObject: true })
  return { data, width: size.width, height: size.height }
}

interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}

/** The part of an image that is not transparent. */
function visible({ data, width, height }: Picture): Bounds | undefined {
  const found = { left: width, top: height, right: 0, bottom: 0 }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue
      if (x < found.left) found.left = x
      if (x >= found.right) found.right = x + 1
      if (y < found.top) found.top = y
      found.bottom = y + 1
    }
  }
  return found.right > 0 ? found : undefined
}

const cellOf = ({ width, height }: Size): Size => ({
  width: Math.ceil((width + 2 * BORDER) / STEP) * STEP,
  height: Math.ceil((height + 2 * BORDER) / STEP) * STEP,
})

/**
 * Cuts off transparent edges. One transparent pixel stays, because an edge gets soft when the
 * sprite is enlarged. Places are even, so that a version with half of the pixels fits too.
 */
function trim(picture: Picture): Bounds {
  const { width, height } = picture
  const whole = { left: 0, top: 0, right: width, bottom: height }
  const bounds = visible(picture)
  if (!bounds) return { left: 0, top: 0, right: 1, bottom: 1 }
  const even = (value: number): number => Math.max(0, Math.floor((value - 1) / 2) * 2)
  const part = {
    left: even(bounds.left),
    top: even(bounds.top),
    right: Math.min(width, bounds.right + 1),
    bottom: Math.min(height, bounds.bottom + 1),
  }
  const cell = cellOf({ width: part.right - part.left, height: part.bottom - part.top })
  const before = cellOf(picture)
  // Not all engines know trimmed sprites, so there has to be a use.
  return cell.width * cell.height < before.width * before.height ? part : whole
}

/** Reads an image, and throws a `LeftOut` when it does not belong into an atlas. */
export async function readSprite(name: string, input: Uint8Array, limit: number): Promise<Sprite> {
  const picture = await decode(input)
  const { left, top, right, bottom } = trim(picture)
  const part = { width: right - left, height: bottom - top }
  const cell = cellOf(part)
  if (cell.width > limit || cell.height > limit) {
    throw new LeftOut(
      `it has ${part.width}x${part.height} pixels, and a page has at most ${limit}x${limit}. Load it alone`,
    )
  }
  const data = Buffer.alloc(cell.width * cell.height * 4)
  const inside = (value: number, size: number): number => Math.max(0, Math.min(size - 1, value))
  // Outside of the image, its last pixels are repeated, which is what engines show there too.
  const start = Math.max(0, BORDER - left)
  const end = Math.min(cell.width, picture.width - left + BORDER)
  for (let y = 0; y < cell.height; y++) {
    const row = inside(top + y - BORDER, picture.height) * picture.width
    const copy = (x: number, count: number): void => {
      const from = (row + inside(left + x - BORDER, picture.width)) * 4
      data.set(picture.data.subarray(from, from + count * 4), (y * cell.width + x) * 4)
    }
    for (let x = 0; x < start; x++) copy(x, 1)
    copy(start, end - start)
    for (let x = end; x < cell.width; x++) copy(x, 1)
  }
  return {
    name,
    part,
    left,
    top,
    source: { width: picture.width, height: picture.height },
    cell: { ...cell, data },
    key: digest(data, `${part.width}x${part.height}x${cell.width}`),
  }
}

/** A sprite on a page, as short as possible, because games download it. */
export type SpriteEntry = [
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  // Only for sprites that lost their transparent edges.
  left?: number,
  top?: number,
  sourceWidth?: number,
  sourceHeight?: number,
]

export interface SpritePage extends Size {
  sprites: SpriteEntry[]
  /** The part of the page that sprites use, from 0 to 1. */
  used: number
  draw(): Buffer
}

/** Puts sprites on as few pages as possible. Those that look the same share a place. */
export function layOut(sprites: readonly Sprite[], limit: number): SpritePage[] {
  const unique = [...new Map(sprites.map((sprite) => [sprite.key, sprite])).values()]
  const { places, pages } = pack(
    unique.map(({ cell }) => cell),
    limit,
    STEP,
  )
  const placeOf = new Map(unique.map(({ key }, i) => [key, places[i]!]))
  return pages.map((size, index) => {
    const own = unique.flatMap((sprite, i) => (places[i]!.page === index ? { ...sprite, ...places[i]! } : []))
    const taken = own.reduce((sum, { cell }) => sum + cell.width * cell.height, 0)
    return {
      ...size,
      used: taken / (size.width * size.height),
      sprites: sprites.flatMap(({ name, key, part, left, top, source }): SpriteEntry[] => {
        const { page, x, y } = placeOf.get(key)!
        if (page !== index) return []
        const whole = part.width === source.width && part.height === source.height
        return [
          whole
            ? [name, x + BORDER, y + BORDER, part.width, part.height]
            : [name, x + BORDER, y + BORDER, part.width, part.height, left, top, source.width, source.height],
        ]
      }),
      draw() {
        const data = Buffer.alloc(size.width * size.height * 4)
        for (const { cell, x, y } of own) {
          for (let row = 0; row < cell.height; row++) {
            const from = row * cell.width * 4
            data.set(cell.data.subarray(from, from + cell.width * 4), ((y + row) * size.width + x) * 4)
          }
        }
        return data
      },
    }
  })
}
