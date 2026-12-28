import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { publicFiles } from '@squeezekit/core'
import type { ResolvedConfig, Rolldown } from 'vite'
import { Skip, halfOf } from './half.ts'
import type { PublicFile } from './public.ts'
import { groupPages, halveSheet, isLarge, readSheet, smallName, type Sheet } from './sheets.ts'
import type { Textures } from './textures.ts'

/** Bitmap fonts and Spine atlases have numbers for their images too, and stay as they are. */
const OWNER = /\.(?:fnt|xml|atlas|atlas\.txt)$/i

export interface SmallFile {
  name: string
  /** The name of the file that it was made from. */
  large: string
  source: string | Uint8Array
}

export interface SmallFiles {
  files: SmallFile[]
  /** Why files with `@2x` have no small version. */
  missing: Map<string, string>
}

export interface SmallRequest {
  config: Pick<ResolvedConfig, 'publicDir'>
  bundle: Rolldown.OutputBundle
  /** What images are. */
  pattern: RegExp
  /** The images in `public/` that belong to the game. */
  images: PublicFile[]
  textures: Textures
}

/** The images that bitmap fonts and atlases name, with the file that does. */
async function ownersOf(files: PublicFile[], pattern: RegExp): Promise<Map<string, string>> {
  const owners = new Map<string, string>()
  await Promise.all(
    files.map(async ({ file, name }) => {
      for (const part of (await readFile(file, 'utf8')).split(/["'\r\n]/)) {
        const image = part.trim()
        if (pattern.test(image)) owners.set(path.posix.join(path.posix.dirname(name), image), name)
      }
    }),
  )
  return owners
}

/** Creates `ui@1x.png` from `ui@2x.png` in `public/`, and the same for sprite sheets. */
export async function createSmallFiles(request: SmallRequest): Promise<SmallFiles> {
  const { config, bundle, pattern, images, textures } = request
  const all = await publicFiles(config, /./)
  const names = new Set(all.map(({ name }) => name))
  const exists = (name: string): boolean => names.has(name) || name in bundle
  /** For PixiJS, a name without a resolution is the same as `@1x`. */
  const hasSmall = (name: string): boolean => exists(smallName(name)) || exists(smallName(name, ''))
  const owners = await ownersOf(
    all.filter(({ name }) => OWNER.test(name)),
    pattern,
  )
  const usable = new Map(images.map(({ file, name }) => [name, file]))

  /** Returns nothing for textures that the options exclude. */
  const halveImage = async (name: string): Promise<{ file: SmallFile; exact: boolean } | undefined> => {
    // PixiJS takes the first one in the path.
    if (name.search(/@[\d.]+x/) !== name.lastIndexOf('@2x')) {
      throw new Skip('its path has another resolution, and PixiJS would use that one')
    }
    const owner = owners.get(name)
    if (owner) throw new Skip(`it belongs to ${owner}`)
    const file = usable.get(name)
    if (!file) throw new Skip('a page, a stylesheet, a manifest or a model uses it too')
    const half = await textures.halve(file)
    if (!half) return undefined
    const { width, height } = halfOf(half.from)
    return {
      file: { name: smallName(name), large: name, source: await readFile(half.file) },
      exact: half.size.width === width && half.size.height === height,
    }
  }

  const sheets = new Map<string, Sheet>()
  for (const { file, name } of all) {
    const sheet = /\.json$/i.test(name) ? await readSheet(file, name) : undefined
    if (sheet) sheets.set(name, sheet)
  }

  const halvePage = async (name: string): Promise<SmallFile[] | undefined> => {
    const sheet = sheets.get(name)
    if (!sheet) throw new Skip('a sprite sheet needs it, and it is not there')
    if (!isLarge(name)) throw new Skip('other pages of the sprite sheet have "@2x" before the extension')
    if (hasSmall(name)) throw new Skip('it has a small version, and other pages of the sprite sheet do not')
    const { image } = sheet
    if (!pattern.test(image) || !names.has(image)) throw new Skip(`there is no image ${image}`)
    if (!isLarge(image)) throw new Skip(`its image ${image} has no "@2x" before the extension`)
    if (hasSmall(image)) throw new Skip(`its image ${image} has a small version without a JSON file`)
    const source = halveSheet(sheet)
    const half = await halveImage(image)
    if (!half) return undefined
    if (!half.exact) throw new Skip('"maxSize" changes the size of its image')
    return [{ name: smallName(name), large: name, source }, half.file]
  }

  const files = new Map<string, SmallFile>()
  const missing = new Map<string, string>()
  /** Adds all files or none, because some of them need the others. */
  const add = async (group: string[], create: (name: string) => Promise<SmallFile[] | undefined>) => {
    const created: SmallFile[] = []
    for (const name of group) {
      try {
        const result = await create(name)
        if (!result) return
        created.push(...result)
      } catch (error) {
        if (!(error instanceof Skip)) throw error
        for (const other of group.filter(isLarge)) missing.set(other, `it only works together with ${name}`)
        missing.set(name, error.message)
        return
      }
    }
    for (const file of created) files.set(file.name, file)
  }

  const inSheets = new Set([...sheets.values()].map(({ image }) => image))
  const single = all.filter(({ name }) => pattern.test(name) && isLarge(name) && !inSheets.has(name))
  await Promise.all([
    ...groupPages(sheets)
      .filter((group) => group.some(isLarge) && !group.every(hasSmall))
      .map((group) => add(group, halvePage)),
    ...single
      .filter(({ name }) => !hasSmall(name))
      .map(({ name }) =>
        add([name], async () => {
          const half = await halveImage(name)
          return half && [half.file]
        }),
      ),
  ])
  const byName = (a: string, b: string): number => (a < b ? -1 : 1)
  return {
    files: [...files.values()].toSorted((a, b) => byName(a.name, b.name)),
    missing: new Map([...missing].toSorted(([a], [b]) => byName(a, b))),
  }
}
