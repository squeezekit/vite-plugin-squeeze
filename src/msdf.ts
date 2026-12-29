import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { digest, fingerprint, safeStem, setOrigin, show, suggest } from '@squeezekit/core'
import { TEXTURE_TOOLS } from '@squeezekit/core/textures'
import sharp from 'sharp'
import { createFilter, normalizePath, type Plugin } from 'vite'
import { LONGEST, type AtlasTools, type PageFacts } from './atlas.ts'
import { drawField, measureField, type DrawnField, type Step } from './field.ts'
import { CHARACTERS, FONT_TOOLS, FontError, readLetters, type Letters, type Pair } from './letters.ts'
import { pack } from './pack.ts'
import { NAME } from './parts.ts'
import { STEP } from './sprites.ts'

/** Raise this when the same font gives another texture or other numbers. */
const VERSION = 1

/** An import such as `./inter.ttf?msdf` or `./inter.ttf?size=64&msdf`. */
const REQUEST = /\.(?:ttf|otf|woff2)\?(?:[^#]*&)?msdf(?:&[^#]*)?$/i

const HELPER = 'virtual:squeezekit-msdf'

const SIZE = 48
const SIZES = { min: 16, max: 256 }

/** What Vite adds to a URL in dev. */
const FOREIGN = new Set(['msdf', 'import', 't', 'v'])

interface FontRequest {
  size: number
  range: number
  /** `undefined` for all characters of the font. */
  characters: number[] | undefined
  /** Whether somebody named the characters, so that each missing one is a surprise. */
  isChosen: boolean
  axes: Record<string, number>
}

const textOf = (codes: Iterable<number>): string => String.fromCodePoint(...codes)

/** `%20` is a space, and a `%` alone stays one. */
const decode = (value: string): string =>
  value.replaceAll(/(?:%[\da-f]{2})+/gi, (part) => {
    try {
      return decodeURIComponent(part)
    } catch {
      return part
    }
  })

/** `latin,U+0400-04FF` -> code points. */
function charactersIn(value: string): number[] | undefined {
  const codes: number[] = []
  let isAll = false
  for (const part of value.split(',').map((one) => one.trim())) {
    const [, from, to = from] = /^U\+([\da-f]{1,6})(?:-(?:U\+)?([\da-f]{1,6}))?$/i.exec(part) ?? []
    if (from) {
      const [first, last] = [Number.parseInt(from, 16), Number.parseInt(to!, 16)]
      if (last < first || last > 0x10ffff) throw new FontError(`"${part}" is not a range of characters`)
      for (let code = first; code <= last; code++) codes.push(code)
    } else if (part === 'all') isAll = true
    else if (Object.hasOwn(CHARACTERS, part)) codes.push(...CHARACTERS[part]!)
    else {
      throw new FontError(
        `"characters" can be names, ranges such as U+0400-04FF, or both. It cannot be ${show(part)}. ` +
          `Use "text" for single characters.${suggest(part, [...Object.keys(CHARACTERS), 'all'])}`,
      )
    }
  }
  return isAll ? undefined : codes
}

/** Reads the settings in an import. They come before `msdf`, so that TypeScript knows the import. */
export function parseRequest(query: string): FontRequest {
  const settings = new Map<string, string>()
  for (const part of query.split('&')) {
    const [name, ...rest] = part.split('=')
    if (name && !FOREIGN.has(name)) settings.set(decode(name), decode(rest.join('=')))
  }
  const take = (name: string): string | undefined => {
    const value = settings.get(name)
    settings.delete(name)
    return value
  }
  const number = (name: string, min: number, max: number, value: string): number => {
    const result = Number(value)
    if (value.trim() === '' || !Number.isInteger(result) || result < min || result > max)
      throw new FontError(`"${name}" has to be a whole number from ${min} to ${max}, got ${show(value)}`)
    return result
  }
  const size = number('size', SIZES.min, SIZES.max, take('size') ?? String(SIZE))
  const range = number('range', 2, size, take('range') ?? String(Math.max(2, Math.round(size / 8))))
  const [named, text] = [take('characters'), take('text')]
  const isChosen = named !== undefined || text !== undefined
  const codes = named === undefined && text !== undefined ? [] : charactersIn(named ?? 'latin')
  const axes: Record<string, number> = {}
  for (const [name, value] of settings) {
    const tag = name === 'weight' ? 'wght' : name
    if (tag.length !== 4) {
      const known = ['characters', 'range', 'size', 'text', 'weight']
      throw new FontError(`there is no setting "${name}".${suggest(name, known)}`)
    }
    const result = Number(value)
    if (value.trim() === '' || !Number.isFinite(result))
      throw new FontError(`"${name}" has to be a number, got ${show(value)}`)
    axes[tag] = result
  }
  // A text without spaces is hard to read, and nobody thinks of adding one.
  const characters = codes && [
    ...new Set([0x20, ...codes, ...Array.from(text ?? '', (one) => one.codePointAt(0)!)]),
  ]
  return { size, range, characters: characters?.toSorted((a, b) => a - b), isChosen, axes }
}

/** A letter, as short as possible, because games download it. */
type Entry = [
  code: number,
  advance: number,
  // Only for letters that are not a space.
  x?: number,
  y?: number,
  width?: number,
  height?: number,
  left?: number,
  top?: number,
]

/** Letters that have the same space around them, and then the amounts with the letters after them. */
type Row = [letters: string, ...amounts: (string | number)[]]

/** What a game gets to know about a font. */
interface Description {
  name: string
  size: number
  range: number
  width: number
  height: number
  lineHeight: number
  /** From the top of a line to the line on which letters stand. */
  base: number
  descender: number
  letters: Entry[]
  kerning: Row[]
  /** All letters have a square place, which PlayCanvas needs. */
  square: boolean
}

/** What the cache keeps about a font. */
interface Layout {
  file: string
  description: Description
  missing: number[]
  joined: number[]
  /** Letters with lines that are too thin for the size. */
  thin: number[]
  isLocked: boolean
}

/** Two digits are less than anybody can see. */
const round = (value: number): number => Math.round(value * 100) / 100

/** Many letters have the same space around them, such as all kinds of an `A`. */
export function rowsOf(kerning: readonly Pair[]): Row[] {
  const byLetter = new Map<number, Map<number, number[]>>()
  for (const [first, second, amount] of kerning) {
    const amounts = byLetter.get(first) ?? new Map<number, number[]>()
    const value = round(amount)
    amounts.set(value, [...(amounts.get(value) ?? []), second])
    byLetter.set(first, amounts)
  }
  const rows = new Map<string, { letters: number[]; amounts: (string | number)[] }>()
  for (const [first, found] of byLetter) {
    const amounts = [...found]
      .toSorted(([a], [b]) => a - b)
      .flatMap(([amount, letters]) => [amount, textOf(letters)])
    const key = JSON.stringify(amounts)
    const row = rows.get(key) ?? { letters: [], amounts }
    row.letters.push(first)
    rows.set(key, row)
  }
  return [...rows.values()].map(({ letters, amounts }) => [textOf(letters), ...amounts])
}

/**
 * Turns the short description into the formats of the engines. It runs in the game.
 *
 * PixiJS puts letters on whole numbers. With eight times larger ones, the space between them is exact.
 * PlayCanvas counts in a size of 32, and from the line on which letters stand.
 */
const HELPER_CODE = `
const pairsOf = (rows) => rows.flatMap(([letters, ...amounts]) => {
  const pairs = []
  for (const one of letters)
    for (let i = 0; i < amounts.length; i += 2)
      for (const other of amounts[i + 1]) pairs.push([one, other, amounts[i]])
  return pairs
})
const forPixi = ({ name, size, range, lineHeight, kerning }, font) => {
  const scale = 8
  const shift = Math.max(0, (lineHeight - size) / 2)
  const chars = {}
  for (const { id, char, x, y, width, height, xoffset, yoffset, xadvance } of font.chars) {
    chars[char] = {
      id, letter: char, page: 0, kerning: {},
      x: x * scale, y: y * scale, width: width * scale, height: height * scale,
      xOffset: xoffset * scale, yOffset: (yoffset - shift) * scale, xAdvance: xadvance * scale
    }
  }
  for (const [one, other, amount] of pairsOf(kerning)) chars[other].kerning[one] = amount * scale
  return {
    data: {
      fontFamily: name, fontSize: size * scale, lineHeight: lineHeight * scale, baseLineOffset: 0,
      pages: [{ id: 0, file: font.pages[0] }], chars,
      distanceField: { type: 'msdf', range: range * scale }
    },
    texture: { resolution: 1 / scale, scaleMode: 'linear', autoGenerateMipmaps: false }
  }
}
const forPlayCanvas = ({ name, size, range, width, height, base, descender, kerning, square }, font) => {
  if (!square) throw new Error('squeezeGame() did not find PlayCanvas in your package.json. Set its option "engine" to "playcanvas".')
  const scale = 32 / size
  const chars = {}
  for (const one of font.chars) {
    chars[one.char] = {
      id: one.id, letter: one.char, map: 0, x: one.x, y: one.y, width: one.width, height: one.height,
      xadvance: one.xadvance * scale, xoffset: -one.xoffset * scale,
      yoffset: (one.yoffset + one.height - base) * scale,
      scale: size / 32, range: range * scale,
      bounds: [0, -descender * scale, one.xadvance * scale, base * scale]
    }
  }
  const pairs = {}
  for (const [one, other, amount] of pairsOf(kerning))
    (pairs[one.codePointAt(0)] ??= {})[other.codePointAt(0)] = amount * scale
  return { version: 3, type: 'msdf', intensity: 0, info: { face: name, width, height, maps: [{ width, height }] }, chars, kerning: pairs }
}
export const createFont = (page, facts) => {
  const { name, size, range, width, height, lineHeight, base } = facts
  const padding = Math.ceil(range / 2)
  const font = {
    pages: [page],
    info: {
      face: name, size, bold: 0, italic: 0, charset: [], unicode: 1, stretchH: 100, smooth: 1, aa: 1,
      padding: [padding, padding, padding, padding], spacing: [0, 0], outline: 0
    },
    common: {
      lineHeight, base, scaleW: width, scaleH: height, pages: 1, packed: 0,
      alphaChnl: 0, redChnl: 0, greenChnl: 0, blueChnl: 0
    },
    distanceField: { fieldType: 'msdf', distanceRange: range },
    chars: facts.letters.map(([id, xadvance, x = 0, y = 0, width = 0, height = 0, xoffset = 0, top = 0], index) => ({
      id, index, char: String.fromCodePoint(id), x, y, width, height, xoffset,
      yoffset: width ? base + top : 0, xadvance, page: 0, chnl: 15
    })),
    kernings: pairsOf(facts.kerning).map(([one, other, amount]) => ({
      first: one.codePointAt(0), second: other.codePointAt(0), amount
    }))
  }
  // They are not a part of the JSON format, and only one of them is needed.
  let pixi, playcanvas
  return Object.defineProperties(font, {
    pixi: { get: () => (pixi ??= forPixi(facts, font)) },
    playcanvas: { get: () => (playcanvas ??= forPlayCanvas(facts, font)) }
  })
}
`

export interface TextFonts {
  /** The code of `import font from './font.ttf?msdf'`. */
  load(id: string): Promise<{ code: string }>
  facts(file: string): PageFacts | undefined
  /** Which import a texture belongs to. */
  requestOf(texture: string): string | undefined
}

export interface TextFontTools extends AtlasTools {
  /** PlayCanvas can only draw letters from square places. */
  square: boolean
}

/** Usual fonts lose up to 0.03 of an outline, and thin lines with gaps 0.05 to 0.7. */
const LOST = 0.05

/** Draws all letters on one page. */
async function draw(
  { letters }: Letters,
  { range }: FontRequest,
  square: boolean,
  limit: number,
): Promise<{ data: Uint8Array; width: number; height: number; entries: Entry[]; thin: number[] }> {
  /** Letters that look the same, such as the Latin and the Greek A, share a place. */
  const outlines = new Map<string, readonly Step[]>()
  const cells: { width: number; height: number }[] = []
  const keys = letters.map(({ outline }) => {
    const key = JSON.stringify(outline)
    if (outlines.has(key)) return key
    const place = measureField(outline, range, square)
    if (!place) return undefined
    outlines.set(key, outline)
    // One pixel between the letters is enough, because the last ones of a field are empty.
    const [width, height] = [place.width, place.height].map((side) => Math.ceil((side + 1) / STEP) * STEP)
    cells.push({ width: width!, height: height! })
    return key
  })
  // Drawing takes much longer than this, so nobody has to wait for the error.
  const isTooLarge = cells.some(({ width, height }) => width > limit || height > limit)
  const { places, pages } = isTooLarge ? { places: [], pages: [] } : pack(cells, limit, STEP)
  if (isTooLarge || pages.length > 1) {
    throw new FontError(
      `its ${letters.length} letters do not fit on a texture with ${limit}x${limit} pixels. ` +
        'Use a smaller "size" or fewer "characters"',
    )
  }
  const fields = new Map<string, DrawnField>()
  let last = performance.now()
  for (const [key, outline] of outlines) {
    const field = drawField(outline, range, square)
    if (field) fields.set(key, field)
    if (performance.now() - last < 50) continue
    // The dev server has other things to do as well.
    await setImmediate()
    last = performance.now()
  }
  const { width, height } = pages[0] ?? { width: STEP, height: STEP }
  const data = new Uint8Array(width * height * 3)
  const placeOf = new Map<string, { x: number; y: number }>()
  for (const [i, key] of [...outlines.keys()].entries()) {
    const { x, y } = places[i]!
    const field = fields.get(key)
    if (!field) continue
    placeOf.set(key, { x, y })
    for (let row = 0; row < field.height; row++) {
      const from = row * field.width * 3
      data.set(field.data.subarray(from, from + field.width * 3), ((y + row) * width + x) * 3)
    }
  }
  const entries = letters.map(({ code, advance }, i): Entry => {
    const key = keys[i] ?? ''
    const [field, place] = [fields.get(key), placeOf.get(key)]
    if (!field || !place) return [code, round(advance)]
    const { x, y } = place
    return [code, round(advance), x, y, field.width, field.height, field.left, field.top]
  })
  const thin = letters.filter((_, i) => (fields.get(keys[i] ?? '')?.lost ?? 0) > LOST)
  return { data, width, height, entries, thin: thin.map(({ code }) => code) }
}

/** At most this many missing characters are named. */
const NAMED = 40

const listOf = (codes: readonly number[]): string =>
  codes
    .slice(0, NAMED)
    .map((code) => String.fromCodePoint(code))
    .join(' ') + (codes.length > NAMED ? ` and ${codes.length - NAMED} others` : '')

/** Turns fonts into textures from which engines draw sharp text at any size. */
export function createTextFonts(tools: TextFontTools): TextFonts {
  const { config, cache, options, textures, dev, report, square } = tools
  const { include = null, exclude = null, maxSize = false } = options || {}
  const accepts = createFilter(include, exclude, { resolve: config.root })
  const limit = Math.max(1, Math.floor(Math.min(LONGEST, maxSize || LONGEST) / STEP)) * STEP
  const known = new Map<string, PageFacts>()
  const requests = new Map<string, string>()

  /** Reads the font and draws its letters, unless an earlier build already did. */
  const create = async (
    file: string,
    input: Buffer,
    request: FontRequest,
    smallest: boolean,
  ): Promise<{ layout: Layout; texture: string }> => {
    const settings = [request.size, request.range, request.characters, request.axes, square, limit, smallest]
    const key = digest(
      input,
      path.basename(file),
      fingerprint([VERSION, FONT_TOOLS, TEXTURE_TOOLS, settings]),
    )
    const read = async (): Promise<{ layout: Layout; texture: string } | undefined> => {
      const about = await cache.find(key, 'about.json')
      if (!about) return undefined
      const layout = JSON.parse(await readFile(about.file, 'utf8')) as Layout
      const texture = await cache.find(key, layout.file)
      return texture && { layout, texture: texture.file }
    }
    const finished = await read()
    if (finished) return finished
    const name = `${safeStem(file, 'font')}-msdf.png`
    const drawAll = async (): Promise<{ layout: Layout; png: Buffer }> => {
      const letters = await readLetters(input, request)
      const page = await draw(letters, request, square, limit)
      const { width, height } = page
      const layout = {
        file: name,
        description: {
          name: path.parse(file).name,
          size: request.size,
          range: request.range,
          width,
          height,
          lineHeight: round(letters.ascender + letters.descender + letters.lineGap),
          base: round(letters.ascender),
          descender: round(letters.descender),
          letters: page.entries,
          kerning: rowsOf(letters.kerning),
          square,
        },
        missing: letters.missing,
        joined: letters.joined,
        thin: page.thin,
        isLocked: letters.isLocked,
      }
      const png = await sharp(page.data, { raw: { width, height, channels: 3 }, limitInputPixels: false })
        .png(smallest ? { compressionLevel: 9, adaptiveFiltering: true } : { compressionLevel: 1 })
        .toBuffer()
      return { layout, png }
    }
    let drawn: ReturnType<typeof drawAll> | undefined
    // An interrupted build can have left one of the two files, and the other one needs the letters again.
    const once = (): ReturnType<typeof drawAll> => (drawn ??= drawAll())
    const texture = await cache.store(key, name, async () => (await once()).png)
    const about = await cache.store(key, 'about.json', async () =>
      Buffer.from(JSON.stringify((await once()).layout)),
    )
    const layout = JSON.parse(await readFile(about.file, 'utf8')) as Layout
    return { layout, texture: texture.file }
  }

  const load: TextFonts['load'] = async (id) => {
    const place = id.indexOf('?')
    const file = path.normalize(id.slice(0, place))
    const label = report.relative(file)
    try {
      const request = parseRequest(id.slice(place + 1))
      const compress = textures && accepts(file) ? textures : undefined
      const input = await readFile(file)
      const { layout, texture } = await create(file, input, request, !dev && !compress)
      // A loss would move the outlines, so the page always stays exact.
      const page = compress
        ? await compress.page(texture, true)
        : { file: texture, bytes: (await stat(texture)).size }
      setOrigin(page.file, file)
      const { description, missing, joined, thin, isLocked } = layout
      const { width, height, letters } = description
      known.set(path.normalize(page.file), { width, height, label: `${label}, letters`, parts: [label] })
      requests.set(path.normalize(page.file), id)
      const names = missing.length > 0 ? listOf(missing) : undefined
      report.letters(id, { label, letters: letters.length, bytes: page.bytes, width, height, missing: names })
      // Hardly any font has everything that we choose. The report of a build names it too.
      if (names && (request.isChosen || dev))
        report.warn(`${label} has no ${names}. Texts lose these characters.`)
      if (joined.length > 0) {
        report.warn(
          `${label}: engines do not join letters, so texts with ${listOf(joined)} look wrong. Draw them with the browser.`,
        )
      }
      if (thin.length > 0) {
        report.warn(
          `${label} has lines that are too thin for ${request.size} pixels, so they have gaps in ${listOf(thin)}. ` +
            'Use a larger "size" or a "weight" with thicker lines.',
        )
      }
      if (isLocked) report.warn(`${label} says that its license does not allow to embed it. Ask its author.`)
      return {
        code: [
          `import { createFont } from ${JSON.stringify(HELPER)}`,
          `import page from ${JSON.stringify(normalizePath(page.file))}`,
          `export default createFont(page, ${JSON.stringify(description)})`,
        ].join('\n'),
      }
    } catch (error) {
      if (!(error instanceof FontError)) throw error
      const message = `Cannot create letters from ${label}: ${error.message.replace(/\.$/, '')}.`
      throw Object.assign(new Error(message, { cause: error }), { id: file, plugin: NAME })
    }
  }

  const results = new Map<string, ReturnType<TextFonts['load']>>()
  return {
    facts: (file) => known.get(path.normalize(file)),
    requestOf: (texture) => requests.get(path.normalize(texture)),
    load(id) {
      let result = results.get(id)
      if (!result) {
        result = load(id)
        results.set(id, result)
        // In dev, the font can be another one when somebody asks again.
        const forget = (): void => void results.delete(id)
        if (!textures) result.then(forget, forget)
      }
      return result
    },
  }
}

/** Makes `import font from './font.ttf?msdf'` work, in a build and in dev. */
export function msdfPlugin(name: string, fonts: () => TextFonts): Plugin {
  return {
    name,
    enforce: 'pre',
    resolveId: {
      filter: { id: [REQUEST, new RegExp(`^${HELPER}$`)] },
      async handler(id, importer, options) {
        if (id === HELPER) return { id: `\0${HELPER}`, moduleSideEffects: false }
        const place = id.indexOf('?')
        // The font can also be in a package, or behind an alias.
        const resolved = await this.resolve(id.slice(0, place), importer, { ...options, skipSelf: true })
        if (!resolved || resolved.external) return undefined
        const file = resolved.id.split('?')[0]!
        return { id: `${file}${id.slice(place)}`, moduleSideEffects: false }
      },
    },
    load: {
      filter: { id: [REQUEST, new RegExp(`^\0${HELPER}$`)] },
      async handler(id) {
        if (id === `\0${HELPER}`) return { code: HELPER_CODE, map: { mappings: '' } }
        this.addWatchFile(path.normalize(id.split('?')[0]!))
        const { code } = await fonts().load(id)
        return { code, map: { mappings: '' }, moduleSideEffects: false }
      },
    },
  }
}
