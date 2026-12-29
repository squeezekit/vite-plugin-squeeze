import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  digest,
  fingerprint,
  originOf,
  safeStem,
  setOrigin,
  type Cache,
  type Variant,
} from '@squeezekit/core'
import {
  QUALITY_VERSION,
  TEXTURE_TOOLS,
  encodeTexture,
  fitTexture,
  inspectTexture,
  sizeOfTexture,
  type Size,
} from '@squeezekit/core/textures'
import { createFilter, type ResolvedConfig } from 'vite'
import { Skip, halfOf, halve } from './half.ts'
import { isData } from './kind.ts'
import { KTX2, KTX2_TOOLS, KTX2_VERSION, shrinkKtx2, sizeOfKtx2 } from './ktx2.ts'
import type { ResolvedTextures } from './options.ts'
import { NAME } from './parts.ts'
import { unusualPng } from './png.ts'
import type { Report } from './report.ts'

/** Raise this when the same options and tools give other textures than before. */
const VERSION = 1
/** The same for versions with half of the pixels. */
const HALF_VERSION = 1
/** The same for pages of an atlas. */
const PAGE_VERSION = 1

/** WebP files cannot have longer sides. */
const LONGEST_WEBP = 16_383

export interface TextureFacts extends Size {
  /** The path of the original file. */
  original: string
  /** Bytes of the original file and of the one in the output. */
  before: number
  after: number
}

/** What the cache keeps about a texture. */
interface Decision {
  /** The name of the new file. Without one, the original stays. */
  name?: string
  /** The name says that it is lossless, for the report. */
  exact?: boolean
  size: Size
  from?: Size
  reason?: string
}

/** A version of a texture for small screens. */
export interface Half {
  file: string
  size: Size
  /** The size of the original. */
  from: Size
}

export interface Textures {
  /** Creates a smaller texture. Without one, the original stays. */
  squeeze(file: string): Promise<string | undefined>
  /**
   * Creates a version with half of the width and height, always from the original. Returns nothing
   * for textures that the options exclude, and throws a `Skip` when there cannot be one.
   */
  halve(file: string): Promise<Half | undefined>
  /**
   * Compresses a page of an atlas, which is a PNG file in the cache. `exact` is for pages with numbers.
   * With `half`, the new file has half of the width and height.
   */
  page(file: string, exact: boolean, half?: boolean): Promise<Variant>
  /** What is known about a file in the output, by the path of the original or the new file. */
  facts(file: string): TextureFacts | undefined
}

export interface TextureTools {
  config: ResolvedConfig
  cache: Cache
  options: ResolvedTextures
  report: Report
  onError: 'fail' | 'warn'
  /** Folders with files of other plugins. */
  foreign: string[]
  /** The formats of KTX2 files that an engine of the project opens, also with Zstandard. */
  ktx2: readonly number[]
}

/** What `create` has to know about a file. */
interface Job {
  half: boolean
  /** Pages of an atlas have no name that says what they are, so this is already known. */
  page?: { exact: boolean }
}

const inside = (folder: string, file: string): boolean => !path.relative(folder, file).startsWith('..')

/** Decides what happens with a texture, and creates the new file. */
async function decide(
  file: string,
  input: Uint8Array,
  {
    cache,
    options,
    key,
    data,
    half,
    page,
  }: { cache: Cache; options: ResolvedTextures; key: string; data: boolean } & Job,
): Promise<Decision> {
  const info = await inspectTexture(input)
  if (!info) throw new Error('this is not an image that sharp can read')
  const { width, height } = info
  const keep = (reason: string): Decision => ({ size: { width, height }, reason })
  if (info.animated) return keep('it is animated')
  if (info.turned) return keep('it is turned by its metadata')
  // Some games read these numbers with their own code, because browsers only keep 8 bits.
  if (info.bits > 8) return keep(`it has ${info.bits} bits for each number`)
  if (info.profile) return keep('it has a color profile other than sRGB')
  const unusual = unusualPng(input)
  if (unusual) return keep(unusual)

  if (half && Math.min(width, height) < 2) return keep('one of its sides has only one pixel')
  const large = fitTexture(info, options.maxSize)
  const size = half ? halfOf(large) : large
  if (Math.max(size.width, size.height) > LONGEST_WEBP) return keep('it is too large for WebP')
  const smaller = size.width < width || size.height < height
  if (!smaller && (info.format === 'webp' || info.format === 'avif')) return keep('it is already compressed')
  const exact = page ? page.exact : data || (await isData(file, input))
  // Without any loss, a JPEG would grow a lot. It is not exact anyway.
  if (exact && info.lossy && !smaller) return keep('it holds numbers, and would be larger without any loss')
  // Without any loss, AVIF files are larger than WebP files.
  const format = exact ? (info.lossy ? 'jpeg' : 'webp') : options.format
  const name = `${safeStem(file, 'texture')}.${format === 'jpeg' ? 'jpg' : format}`
  const kind = exact ? 'data' : 'color'
  const variant = await cache.store(key, name, async () =>
    encodeTexture({
      input: half ? await halve(input, kind) : input,
      format,
      kind,
      size,
      settings: format === 'jpeg' ? {} : options.encode[format],
      chosen: format === 'jpeg' ? [] : options.chosen[format],
    }),
  )
  // The PNG file of a page was written fast, so its size says nothing.
  if (!page && !smaller && variant.bytes >= input.byteLength) return keep('it cannot get smaller')
  return { name, exact, size, ...(smaller ? { from: { width, height } } : {}) }
}

/** Makes the textures smaller that scripts load. */
export function createTextures(tools: TextureTools): Textures {
  const { config, cache, options, report, onError, foreign, ktx2 } = tools
  const resolve = { resolve: config.root }
  const accepts = createFilter(options.include, options.exclude, resolve)
  const chosenData = options.data === null ? () => false : createFilter(options.data, null, resolve)
  const known = new Map<string, TextureFacts>()
  const results = new Map<string, Promise<string | undefined>>()

  /** Takes the new file from the cache, or creates it. */
  const create = async (file: string, input: Uint8Array, { half, page }: Job) => {
    const data = page ? page.exact : chosenData(file)
    // The pages of an atlas already follow `maxSize`.
    const own = page ? { ...options, maxSize: false as const } : options
    const settings = { ...own, include: 0, exclude: 0, smallScreens: undefined }
    // The name decides about the kind of a texture, so the same content can give two files.
    const key = digest(
      input,
      path.basename(file),
      fingerprint([
        VERSION,
        QUALITY_VERSION,
        TEXTURE_TOOLS,
        data,
        settings,
        ...(half ? [{ half: HALF_VERSION }] : []),
        ...(page ? [{ page: PAGE_VERSION }] : []),
      ]),
    )
    const about = await cache.find(key, 'about.json')
    let decision: Decision
    if (about) decision = JSON.parse(await readFile(about.file, 'utf8')) as Decision
    else {
      decision = await decide(file, input, { cache, options: own, key, data, half, ...(page && { page }) })
      await cache.store(key, 'about.json', async () => Buffer.from(JSON.stringify(decision)))
    }
    const variant = decision.name ? await cache.find(key, decision.name) : undefined
    return { decision, variant, cached: Boolean(about) }
  }

  const run = async (file: string): Promise<string | undefined> => {
    const input = await readFile(file)
    if (!accepts(file)) {
      const size = await sizeOfTexture(input)
      if (size) known.set(file, { ...size, original: file, before: input.length, after: input.length })
      return undefined
    }
    const { decision, variant, cached } = await create(file, input, { half: false })
    if (!variant) {
      known.set(file, { ...decision.size, original: file, before: input.length, after: input.length })
      if (decision.reason) report.skipped(report.relative(file), '', decision.reason)
      return undefined
    }
    const facts = { ...decision.size, original: file, before: input.length, after: variant.bytes }
    known.set(file, facts).set(variant.file, facts)
    setOrigin(variant.file, file)
    report.variant(variant.file, cached)
    report.texture(file, { ...facts, exact: decision.exact ?? false, from: decision.from })
    return variant.file
  }

  /** The size of such a texture in memory depends on more than its pixels, so `facts` does not know it. */
  const runKtx2 = async (file: string): Promise<string | undefined> => {
    if (!accepts(file)) return undefined
    const input = await readFile(file)
    const formats = [...new Set(ktx2)].toSorted((a, b) => a - b)
    const key = digest(input, path.basename(file), fingerprint([KTX2_VERSION, KTX2_TOOLS, formats]))
    const name = `${safeStem(file, 'texture')}.ktx2`
    let about = await cache.find(key, 'about.json')
    const cached = Boolean(about)
    if (!about) {
      const reason = await cache
        .store(key, name, () => shrinkKtx2(input, formats))
        .then(() => undefined)
        .catch((error: unknown) => (error instanceof Skip ? error.message : Promise.reject(error)))
      about = await cache.store(key, 'about.json', async () => Buffer.from(JSON.stringify({ reason })))
    }
    const { reason } = JSON.parse(await readFile(about.file, 'utf8')) as Pick<Decision, 'reason'>
    const variant = reason === undefined ? await cache.find(key, name) : undefined
    if (!variant) {
      if (reason) report.skipped(report.relative(file), '', reason)
      return undefined
    }
    setOrigin(variant.file, file)
    report.variant(variant.file, cached)
    const sizes = { ...sizeOfKtx2(input), before: input.length, after: variant.bytes }
    report.texture(file, { ...sizes, exact: false, packed: true, from: undefined })
    return variant.file
  }

  const runHalf = async (file: string): Promise<Half | undefined> => {
    if (!accepts(file)) return undefined
    const { decision, variant } = await create(file, await readFile(file), { half: true })
    if (!variant) throw new Skip(decision.reason)
    return { file: variant.file, size: decision.size, from: decision.from ?? decision.size }
  }

  /** What `onError` says about files that cannot be read. */
  const explain = (file: string, error: unknown): undefined => {
    if (error instanceof Skip) throw error
    const reason = error instanceof Error ? error.message : String(error)
    const message = `Cannot change the texture ${report.relative(file)}: ${reason}.`
    if (onError === 'fail') {
      throw Object.assign(new Error(message, { cause: error }), { id: file, plugin: NAME })
    }
    report.warn(message)
  }

  return {
    facts: (file) => known.get(path.normalize(file)),
    async page(file, exact, half = false) {
      const { decision, variant } = await create(file, await readFile(file), { half, page: { exact } })
      if (!variant) throw new Error(`cannot compress a page of an atlas, because ${decision.reason}`)
      return variant
    },
    halve: (file) => runHalf(file).catch((error: unknown) => explain(file, error)),
    squeeze(input) {
      const file = path.normalize(input)
      // Images in markup belong to `squeezeImages()`, and those of this plugin are finished.
      if (originOf(file) || foreign.some((folder) => inside(folder, file))) return Promise.resolve(undefined)
      let result = results.get(file)
      if (!result) {
        const task = KTX2.test(file) ? runKtx2(file) : run(file)
        result = task.catch((error: unknown) => explain(file, error))
        results.set(file, result)
      }
      return result
    },
  }
}
