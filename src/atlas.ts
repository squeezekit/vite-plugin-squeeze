import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { digest, fingerprint, safeStem, setOrigin, type Cache } from '@squeezekit/core'
import { TEXTURE_TOOLS, type Size } from '@squeezekit/core/textures'
import sharp from 'sharp'
import { createFilter, normalizePath, type Plugin, type ResolvedConfig, type ViteDevServer } from 'vite'
import { isData } from './kind.ts'
import type { ResolvedTextures } from './options.ts'
import { NAME } from './parts.ts'
import type { Report } from './report.ts'
import {
  LeftOut,
  STEP,
  imagesIn,
  isImage,
  layOut,
  readSprite,
  reasonFor,
  type Sprite,
  type SpriteEntry,
  type SpritePage,
} from './sprites.ts'
import type { Textures } from './textures.ts'

/** Raise this when the same images give another atlas. */
const VERSION = 1

/** Practically all phones can load textures of this size. */
export const LONGEST = 4096

/** A sprite with this many pixels needs 4 MB of graphics memory. */
const LARGE = 1024 * 1024

const QUERY = '?atlas'

/** `@2x` in a path, the way PixiJS reads it. */
const RESOLUTION = /@(\d+(?:\.\d+)?)x/

/** What the cache keeps about a page. */
interface Page extends Size {
  /** The name of the PNG file in the cache. */
  file: string
  scale: number
  /** The page holds numbers for a shader, or files that the user wants to keep exactly. */
  exact: boolean
  used: number
  sprites: SpriteEntry[]
}

interface Layout {
  pages: Page[]
  /** The names of images that are not in the atlas, with the reasons. */
  leftOut: [name: string, reason: string][]
  /** How many images look like another one. */
  repeated: number
}

/** What is known about a page in the output. */
export interface PageFacts extends Size {
  label: string
  /** The images on it, by their paths from the Vite root. */
  parts: string[]
}

export interface Atlases {
  /** The code of `import atlas from './folder?atlas'`. */
  load(folder: string): Promise<{ code: string; files: string[]; folders: string[] }>
  facts(file: string): PageFacts | undefined
  /** The files for small screens, with the large ones. */
  small: ReadonlyMap<string, string>
}

export interface AtlasTools {
  config: Pick<ResolvedConfig, 'root'>
  cache: Cache
  options: ResolvedTextures | false
  /** Makes the pages smaller. Without it, they stay PNG files. */
  textures: Textures | undefined
  /** In dev, time counts more than size, and there is no report. */
  dev: boolean
  report: Report
  onError: 'fail' | 'warn'
}

/** The smallest PNG file, or one that is written fast. */
async function writePng(page: SpritePage, smallest: boolean): Promise<Uint8Array> {
  const { width, height } = page
  const image = sharp(page.draw(), { raw: { width, height, channels: 4 }, limitInputPixels: false })
  if (!smallest) return image.png({ compressionLevel: 1 }).toBuffer()
  const files = await Promise.all(
    [true, false].map((adaptiveFiltering) =>
      image.clone().png({ compressionLevel: 9, adaptiveFiltering }).toBuffer(),
    ),
  )
  return files[0]!.length <= files[1]!.length ? files[0]! : files[1]!
}

const HELPER = 'virtual:squeezekit-atlas'

/**
 * Turns the short lists of sprites into the format of TexturePacker, which most engines read. It
 * runs in the game. A page with a version for small screens has twice the pixels that these show.
 */
const PAGE_CODE = `
const createPage = ([large, small, width, height, scale, sprites]) => {
  const half = small && globalThis.devicePixelRatio <= 1
  const size = (value) => half ? Math.ceil(value / 2) : value
  const image = half ? small : large
  const frames = {}
  for (const [filename, ...numbers] of sprites) {
    const [x, y, w, h, left = 0, top = 0, sourceW = w, sourceH = h] = numbers.map(size)
    frames[filename] = {
      filename,
      frame: { x, y, w, h },
      rotated: false,
      trimmed: numbers.length > 4,
      spriteSourceSize: { x: left, y: top, w, h },
      sourceSize: { w: sourceW, h: sourceH }
    }
  }
  const meta = { image, format: 'RGBA8888', size: { w: size(width), h: size(height) }, scale: half ? scale / 2 : scale }
  return { image, frames, meta }
}
`
const HELPER_CODE = `${PAGE_CODE}export const createAtlas = (list) => {
  const pages = list.map(createPage)
  return { pages, textures: pages.map(({ frames, meta }) => ({ ...meta, frames: Object.values(frames) })) }
}
`

/**
 * A worker does not know the screen. Its imports run before any message of the page arrives, so this one
 * only chooses the pages when the game uses them for the first time.
 */
const WORKER_HELPER_CODE = `${PAGE_CODE}export const createAtlas = (list) => {
  let pages, textures
  return {
    get pages() {
      return (pages ??= list.map(createPage))
    },
    get textures() {
      return (textures ??= this.pages.map(({ frames, meta }) => ({ ...meta, frames: Object.values(frames) })))
    }
  }
}
`

export function createAtlases({
  config,
  cache,
  options,
  textures,
  dev,
  report,
  onError,
}: AtlasTools): Atlases {
  const { root } = config
  const resolve = { resolve: root }
  const { data = null, include = null, exclude = null, maxSize = false, smallScreens = false } = options || {}
  const accepts = createFilter(include, exclude, resolve)
  const chosenData = data === null ? () => false : createFilter(data, null, resolve)
  const limit = Math.max(1, Math.floor(Math.min(LONGEST, maxSize || LONGEST) / STEP)) * STEP
  const known = new Map<string, PageFacts>()
  const small = new Map<string, string>()

  /** Reads the images and creates the pages, unless an earlier build already did. */
  const arrange = async (
    folder: string,
    images: { file: string; name: string; input: Uint8Array }[],
    smallest: boolean,
  ): Promise<{ layout: Layout; files: string[] }> => {
    const settings = images.map(({ file, name }) => ({
      scale: Number(RESOLUTION.exec(`${report.relative(folder)}/${name}`)?.[1] ?? 1) || 1,
      chosen: chosenData(file),
    }))
    const key = digest(
      fingerprint([
        VERSION,
        TEXTURE_TOOLS,
        path.basename(folder),
        limit,
        smallest,
        Boolean(options),
        onError,
      ]),
      ...images.flatMap(({ name, input }, i) => [JSON.stringify([name, settings[i]]), digest(input)]),
    )
    const about = await cache.find(key, 'about.json')
    if (about) {
      const layout = JSON.parse(await readFile(about.file, 'utf8')) as Layout
      const files = await Promise.all(layout.pages.map(({ file }) => cache.find(key, file)))
      const found = files.flatMap((file) => file?.file ?? [])
      if (found.length === files.length) return { layout, files: found }
    }

    const leftOut: Layout['leftOut'] = []
    const read = await Promise.all(
      images.map(async ({ file, name, input }) => {
        try {
          return await readSprite(name, input, limit)
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error)
          if (!(error instanceof LeftOut) && onError === 'fail') {
            const message = `Cannot put ${report.relative(file)} into an atlas: ${reason}.`
            throw Object.assign(new Error(message, { cause: error }), { id: file, plugin: NAME })
          }
          leftOut.push([name, reason])
          return undefined
        }
      }),
    )
    // Sprites are pictures, no matter what their names are. Only a whole folder can hold numbers.
    let numbers = options !== false && images.length > 0
    for (const { input } of images) {
      if (!numbers) break
      numbers = await isData(`${folder}.png`, input).catch(() => false)
    }
    // A file has one format, and engines read one scale for each page.
    const groups = new Map<string, Sprite[]>()
    for (const [i, sprite] of read.entries()) {
      if (!sprite) continue
      const { scale, chosen } = settings[i]!
      const group = JSON.stringify([scale, numbers || chosen])
      groups.set(group, [...(groups.get(group) ?? []), sprite])
    }
    const drawn = [...groups].flatMap(([group, sprites]) => {
      const [scale, exact] = JSON.parse(group) as [number, boolean]
      return layOut(sprites, limit).map((page) => ({ page, scale, exact }))
    })
    const stem = safeStem(`${folder}.png`, 'atlas')
    const pages: Page[] = drawn.map(({ page, scale, exact }, i) => ({
      file: `${stem}${drawn.length > 1 ? `-${i + 1}` : ''}.png`,
      width: page.width,
      height: page.height,
      scale,
      exact,
      used: page.used,
      sprites: page.sprites,
    }))
    const files = await Promise.all(
      drawn.map(async ({ page }, i) => {
        const variant = await cache.store(key, pages[i]!.file, () => writePng(page, smallest))
        return variant.file
      }),
    )
    const sprites = read.filter((sprite) => sprite !== undefined)
    const repeated = sprites.length - new Set(sprites.map((sprite) => sprite.key)).size
    const layout = { pages, leftOut: leftOut.toSorted(([a], [b]) => (a < b ? -1 : 1)), repeated }
    await cache.store(key, 'about.json', async () => Buffer.from(JSON.stringify(layout)))
    return { layout, files }
  }

  const load: Atlases['load'] = async (folder) => {
    const label = report.relative(folder)
    const { images: found, others } = await imagesIn(folder)
    const images = await Promise.all(
      found.map(async (image) => ({ ...image, input: await readFile(image.file) })),
    )
    // The options are for single files, and a page only has one format.
    const compress = textures && images.every(({ file }) => accepts(file)) ? textures : undefined
    // Players only get the PNG files when nothing else is made from them.
    const { layout, files } = await arrange(folder, images, !dev && !compress)
    const isAlone = layout.pages.length === 1
    const imports: string[] = []
    const importFile = (name: string, file: string): string => {
      imports.push(`import ${name} from ${JSON.stringify(normalizePath(file))}`)
      return name
    }
    const pages = await Promise.all(
      layout.pages.map(async ({ exact, scale }, i) => {
        const png = files[i]!
        const large = compress
          ? await compress.page(png, exact)
          : { file: png, bytes: (await stat(png)).size }
        const half =
          compress && smallScreens && scale === 2 ? await compress.page(png, exact, true) : undefined
        return { large, half }
      }),
    )
    const lists = layout.pages.map(({ width, height, scale, sprites }, i) => {
      const { large, half } = pages[i]!
      const facts = {
        width,
        height,
        label: isAlone ? label : `${label}, page ${i + 1}`,
        parts: sprites.map(([name]) => `${label}/${name}`),
      }
      known.set(path.normalize(large.file), facts)
      setOrigin(large.file, folder)
      const names = [importFile(`large${i}`, large.file)]
      if (half) {
        setOrigin(half.file, folder)
        small.set(path.normalize(half.file), path.normalize(large.file))
        names.push(importFile(`small${i}`, half.file))
      } else names.push('undefined')
      return `[${names.join(', ')}, ${width}, ${height}, ${scale}, ${JSON.stringify(sprites)}]`
    })

    if (images.length === 0)
      report.warn(`The atlas ${label} is empty, because there are no images in the folder.`)
    const missing = [...layout.leftOut, ...others.map((image) => [image.name, reasonFor(image)] as const)]
    if (dev)
      for (const [name, reason] of missing) report.warn(`${label}/${name} is not in the atlas: ${reason}.`)
    report.atlas(folder, {
      images: images.length - layout.leftOut.length,
      repeated: layout.repeated,
      before: images.reduce((sum, { input }) => sum + input.length, 0),
      after: pages.reduce((sum, { large }) => sum + large.bytes, 0),
      small: pages.reduce((sum, { half }) => sum + (half?.bytes ?? 0), 0),
      pages: layout.pages.map(({ width, height, used }) => ({ width, height, used })),
      missing: new Map(missing.toSorted(([a], [b]) => (a < b ? -1 : 1))),
      large: layout.pages.flatMap(({ sprites }) =>
        sprites.flatMap(([name, , , width, height]) =>
          width * height >= LARGE && images.length > 1 ? { name, width, height } : [],
        ),
      ),
    })
    const code = [
      `import { createAtlas } from ${JSON.stringify(HELPER)}`,
      ...imports,
      `export default createAtlas([\n${lists.join(',\n')}\n])`,
    ]
    return {
      code: code.join('\n'),
      files: found.map(({ file }) => file),
      folders: [...new Set([folder, ...found.map(({ file }) => path.dirname(file))])],
    }
  }

  const results = new Map<string, ReturnType<Atlases['load']>>()
  return {
    small,
    facts: (file) => known.get(path.normalize(file)),
    load(folder) {
      let result = results.get(folder)
      if (!result) {
        result = load(folder)
        results.set(folder, result)
        // In dev, the images can be others when somebody asks again.
        const forget = (): void => void results.delete(folder)
        if (!textures) result.then(forget, forget)
      }
      return result
    },
  }
}

/** Comes before the atlas plugin in a worker. */
export const atlasHelperForWorkers = (name: string): Plugin => ({
  name,
  enforce: 'pre',
  load: {
    filter: { id: new RegExp(`^\0${HELPER}$`) },
    handler: () => ({ code: WORKER_HELPER_CODE, map: { mappings: '' } }),
  },
})

const isFolder = (file: string): Promise<boolean> =>
  stat(file).then(
    (entry) => entry.isDirectory(),
    () => false,
  )

/** Makes `import atlas from './folder?atlas'` work, in a build and in dev. */
export function atlasPlugin(
  name: string,
  atlases: () => Atlases,
  configResolved: (config: ResolvedConfig) => void,
): Plugin {
  let root = ''
  let server: ViteDevServer | undefined
  /** Aliases are already replaced. In dev, browsers ask for paths that start at the root. */
  const find = async (url: string, importer: string | undefined): Promise<string | undefined> => {
    const paths = /^\.\.?(?:\/|$)/.test(url)
      ? importer
        ? [path.resolve(path.dirname(importer.split('?')[0]!), url)]
        : []
      : path.isAbsolute(url)
        ? [path.join(root, url), url]
        : []
    for (const file of paths) if (await isFolder(file)) return file
    return undefined
  }
  return {
    name,
    enforce: 'pre',
    configResolved(config) {
      root = config.root
      configResolved(config)
    },
    configureServer(created) {
      server = created
    },
    resolveId: {
      filter: { id: [/\?atlas$/, new RegExp(`^${HELPER}$`)] },
      async handler(id, importer) {
        if (id === HELPER) return { id: `\0${HELPER}`, moduleSideEffects: false }
        const folder = await find(id.slice(0, -QUERY.length), importer)
        return folder && { id: `${normalizePath(folder)}${QUERY}`, moduleSideEffects: false }
      },
    },
    load: {
      filter: { id: [/\?atlas$/, new RegExp(`^\0${HELPER}$`)] },
      async handler(id) {
        if (id === `\0${HELPER}`) return { code: HELPER_CODE, map: { mappings: '' } }
        const folder = path.normalize(id.slice(0, -QUERY.length))
        if (!(await isFolder(folder))) return undefined
        const { code, files, folders } = await atlases().load(folder)
        for (const file of files) this.addWatchFile(file)
        // In dev, Vite would try to import a folder. It already watches those inside of the root.
        if (server) server.watcher.add(folder)
        else for (const one of folders) this.addWatchFile(one)
        return { code, map: { mappings: '' }, moduleSideEffects: false }
      },
    },
    /** Vite knows which files the atlas has, but not that a new one belongs to it. */
    hotUpdate({ file, modules }) {
      if (!isImage(file)) return undefined
      const graph = this.environment.moduleGraph
      const found = new Set(modules)
      for (
        let dir = path.posix.dirname(file);
        dir !== path.posix.dirname(dir);
        dir = path.posix.dirname(dir)
      ) {
        for (const module of graph.getModulesByFile(dir) ?? []) {
          if (module.id?.endsWith(QUERY)) found.add(module)
        }
      }
      return found.size > modules.length ? [...found] : undefined
    },
  }
}
