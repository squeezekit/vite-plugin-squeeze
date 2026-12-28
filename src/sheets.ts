import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { show } from '@squeezekit/core'
import { Skip } from './half.ts'

/** `@2x` right before the extension: `ui@2x.png`, `ui@2x.json` and `ui@2x.png.json`. */
const LARGE = /@2x(?=\.\w+$|\.\w+\.json$)/

export const isLarge = (name: string): boolean => LARGE.test(name)
export const smallName = (name: string, suffix: '@1x' | '' = '@1x'): string => name.replace(LARGE, suffix)

type Values = Record<string, unknown>

/** The JSON file of a sprite sheet, as TexturePacker, AssetPack and others write it for PixiJS. */
export interface Sheet {
  /** The name of its image in the output. */
  image: string
  /** The names of the other files that PixiJS loads with it. */
  pages: string[]
  data: { frames: Record<string, Record<string, Values | undefined> | undefined>; meta: Values }
}

/** Returns nothing for JSON files that are something else. */
export async function readSheet(file: string, name: string): Promise<Sheet | undefined> {
  const text = await readFile(file, 'utf8')
  if (!text.includes('"frames"')) return undefined
  let data: Partial<Sheet['data']> | null
  try {
    data = JSON.parse(text) as Partial<Sheet['data']> | null
  } catch {
    return undefined
  }
  const { frames, meta } = data ?? {}
  if (!frames || typeof frames !== 'object' || typeof meta?.['image'] !== 'string') return undefined
  const beside = (other: string): string => path.posix.join(path.posix.dirname(name), other)
  return {
    image: beside(meta['image']),
    pages: namesIn(meta['related_multi_packs']).map(beside),
    data: { ...data, frames, meta },
  }
}

const namesIn = (list: unknown): string[] =>
  Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []

/** Sprite sheets with several pages only work as a whole. PixiJS starts with any of them. */
export function groupPages(sheets: ReadonlyMap<string, Sheet>): string[][] {
  const links = new Map<string, Set<string>>()
  const link = (from: string, to: string): void => {
    links.set(from, (links.get(from) ?? new Set()).add(to))
  }
  for (const [name, { pages }] of sheets) {
    for (const page of [name, ...pages]) {
      link(name, page)
      link(page, name)
    }
  }
  const seen = new Set<string>()
  const groups: string[][] = []
  for (const name of links.keys()) {
    if (seen.has(name)) continue
    const group = new Set([name])
    for (const page of group) for (const other of links.get(page)!) group.add(other)
    for (const page of group) seen.add(page)
    groups.push([...group])
  }
  return groups
}

/** A sprite that starts or ends between two pixels would show a part of its neighbors. */
function halveNumbers(part: Values | undefined, where: string): void {
  if (!part) return
  for (const key of ['x', 'y', 'w', 'h']) {
    const value = part[key]
    if (value === undefined) continue
    if (typeof value !== 'number' || value % 2 !== 0) {
      throw new Skip(`"${key}" in ${where} is ${show(value)}, and only even numbers can be halved`)
    }
    part[key] = value / 2
  }
}

/**
 * The JSON file for an image with half of the pixels. `anchor` is a part of the size, and PixiJS
 * reads `borders` in units of the screen, so both are the same for all resolutions.
 */
export function halveSheet({ data }: Sheet): string {
  const { frames, meta } = structuredClone(data)
  for (const [name, frame] of Object.entries(frames)) {
    for (const part of ['frame', 'spriteSourceSize', 'sourceSize']) {
      halveNumbers(frame?.[part], `"${part}" of "${name}"`)
    }
  }
  halveNumbers(meta['size'] as Values | undefined, '"size"')
  // It can be 1 for the largest version. PixiJS divides by it, so half of it keeps the size on the screen.
  const scale = Number.parseFloat(String(meta['scale']))
  if (scale) meta['scale'] = typeof meta['scale'] === 'string' ? String(scale / 2) : scale / 2
  meta['image'] = smallName(String(meta['image']))
  const pages = meta['related_multi_packs']
  if (Array.isArray(pages)) {
    meta['related_multi_packs'] = pages.map((page: unknown) =>
      typeof page === 'string' ? smallName(page) : page,
    )
  }
  return JSON.stringify({ ...data, frames, meta })
}
