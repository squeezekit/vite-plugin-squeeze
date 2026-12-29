import { readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import vm from 'node:vm'
import { BitmapFont, Texture, TextureSource } from 'pixi.js'
import sharp from 'sharp'
import { build as viteBuild, createServer, type ViteDevServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { decompress } from 'woff2-encoder'
import type { TextFont } from './any-font?msdf'
import { drawField, type DrawnField, type Step } from '../src/field.ts'
import { squeezeGame, type GameOptions } from '../src/index.ts'
import { CHARACTERS, readLetters } from '../src/letters.ts'
import { parseRequest } from '../src/msdf.ts'
import { fixture, type Files, type Output } from './helpers.ts'

const require = createRequire(import.meta.url)
const FONTS = path.dirname(require.resolve('@fontsource-variable/schibsted-grotesk/package.json'))
const fontFile = (part: string): Promise<Buffer> =>
  readFile(path.join(FONTS, `files/schibsted-grotesk-${part}-wght-normal.woff2`))

let latin: Buffer
let extended: Buffer
beforeAll(async () => {
  ;[latin, extended] = await Promise.all([fontFile('latin'), fontFile('latin-ext')])
})

const median = (a: number, b: number, c: number): number =>
  Math.max(Math.min(a, b), Math.min(Math.max(a, b), c))

/** How far a point is in the letter, as a shader sees it. */
function distanceAt(
  { width, height, left, top, data }: DrawnField,
  range: number,
  x: number,
  y: number,
): number {
  const [u, v] = [x - left - 0.5, y - top - 0.5]
  const [column, row] = [Math.floor(u), Math.floor(v)]
  if (column < 0 || row < 0 || column + 1 >= width || row + 1 >= height) return -range / 2
  const [a, b] = [u - column, v - row]
  const channel = (i: number): number => {
    const at = (x: number, y: number): number => data[(y * width + x) * 3 + i]!
    const upper = at(column, row) * (1 - a) + at(column + 1, row) * a
    return upper * (1 - b) + (at(column, row + 1) * (1 - a) + at(column + 1, row + 1) * a) * b
  }
  return (median(channel(0), channel(1), channel(2)) / 255 - 0.5) * range
}

/** Draws an outline with another program, and returns how many of its pixels look different in the field. */
async function differenceOf(
  steps: readonly Step[],
  field: DrawnField,
  range: number,
  scale = 8,
): Promise<number> {
  const { width, height, left, top } = field
  const d = steps.map(({ type, values }) => type + values.join(' ')).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${height * scale}" viewBox="${left} ${top} ${width} ${height}"><path d="${d}"/></svg>`
  const { data, info } = await sharp(Buffer.from(svg))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  let [wrong, ink] = [0, 0]
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const real = data[(y * info.width + x) * 4 + 3]! > 127
      if (real) ink++
      const distance = distanceAt(field, range, left + (x + 0.5) / scale, top + (y + 0.5) / scale)
      if (distance > 0 !== real) wrong++
    }
  }
  return wrong / ink
}

const polygon = (...points: [number, number][]): Step[] => [
  ...points.map((values, i) => ({ type: i === 0 ? 'M' : 'L', values })),
  { type: 'Z', values: [] },
]
const box = (x: number, y: number, width: number, height: number): Step[] =>
  polygon([x, y], [x + width, y], [x + width, y + height], [x, y + height])

describe('a distance field', () => {
  it('keeps corners sharp, which one channel alone cannot do', async () => {
    const shapes = {
      box: box(0.3, 0.6, 20, 20),
      triangle: polygon([0, 0], [24, 3], [7, 22]),
      arrow: polygon([0, 0], [30, 14], [0, 28], [9, 14]),
    }
    for (const [name, steps] of Object.entries(shapes)) {
      const field = drawField(steps, 6)!
      expect([name, field.repaired]).toEqual([name, 0])
      expect([name, (await differenceOf(steps, field, 6)) < 0.012]).toEqual([name, true])
      const [x, y] = steps[0]!.values as [number, number]
      const [toX, toY] = [steps[1]!, steps.at(-2)!].map(({ values }) => values as [number, number])
      // A point next to the first corner, between its two lines.
      const near = [0, 1].map((i) => {
        const start = [x, y][i]!
        return [toX!, toY!].reduce(
          (sum, end) => sum + ((end[i]! - start) / Math.hypot(end[0] - x, end[1] - y)) * 0.25,
          start,
        )
      }) as [number, number]
      expect([name, distanceAt(field, 6, ...near) > 0]).toEqual([name, true])
    }
    // The same with a single channel.
    const field = drawField(shapes.box, 6)!
    const green = { ...field, data: field.data.map((_, i, all) => all[i - (i % 3) + 1]!) }
    expect(await differenceOf(shapes.box, green, 6)).toBeGreaterThan(await differenceOf(shapes.box, field, 6))
  })

  it('has no lines inside of parts that overlap', async () => {
    const cross = [...box(0, 8, 24, 8), ...box(8, 0, 8, 24)]
    const field = drawField(cross, 6)!
    expect(distanceAt(field, 6, 12, 12)).toBeGreaterThan(2.9)
    expect(distanceAt(field, 6, 8, 12)).toBeGreaterThan(2.9)
    expect(await differenceOf(cross, field, 6)).toBeLessThan(0.012)
    // The same shape, drawn as one line.
    const [a, b, c] = [0, 8, 16]
    const e = 24
    const whole = polygon(
      ...([
        [b, a],
        [c, a],
        [c, b],
        [e, b],
        [e, c],
        [c, c],
        [c, e],
        [b, e],
        [b, c],
        [a, c],
        [a, b],
        [b, b],
      ] as [number, number][]),
    )
    expect(field.data).toEqual(drawField(whole, 6)!.data)
  })

  it('joins parts that only touch', async () => {
    const parts = [...box(0, 0, 14, 20), ...box(14, 5, 10, 6)]
    const whole = polygon([0, 0], [14, 0], [14, 5], [24, 5], [24, 11], [14, 11], [14, 20], [0, 20])
    const field = drawField(parts, 6)!
    expect(distanceAt(field, 6, 14, 8)).toBeGreaterThan(2)
    expect(await differenceOf(whole, field, 6)).toBeLessThan(0.02)
    expect(field.data).toEqual(drawField(whole, 6)!.data)
  })

  it('keeps holes, whatever direction the outline has', async () => {
    const hole = polygon([6, 6], [6, 18], [18, 18], [18, 6])
    const ring = [...box(0, 0, 24, 24), ...hole]
    const field = drawField(ring, 6)!
    expect(distanceAt(field, 6, 12, 12)).toBeLessThan(-2.9)
    expect(await differenceOf(ring, field, 6)).toBeLessThan(0.02)
    const mirrored = ring.map(({ type, values: [x, y] }) => ({
      type,
      values: x === undefined ? [] : [24 - x, y!],
    }))
    expect(distanceAt(drawField(mirrored, 6)!, 6, 12, 12)).toBeLessThan(-2.9)
    expect(await differenceOf(mirrored, drawField(mirrored, 6)!, 6)).toBeLessThan(0.02)
  })

  it('looks like the letters of a real font, also when their parts overlap', async () => {
    for (const wght of [400, 900]) {
      const { letters } = await readLetters(latin, {
        size: 48,
        characters: Array.from('Rg&@k8ßğÅ%', (char) => char.codePointAt(0)!),
        axes: { wght },
      })
      expect(letters.length).toBeGreaterThan(8)
      for (const { code, outline } of letters) {
        const field = drawField(outline, 6)!
        const char = String.fromCodePoint(code)
        expect([char, wght, (await differenceOf(outline, field, 6)) < 0.02]).toEqual([char, wght, true])
        expect([char, field.lost < 0.03]).toEqual([char, true])
      }
    }
  })

  it('says how much of a line is lost when it is too thin', () => {
    expect(drawField(box(0, 0, 20, 4), 6)!.lost).toBe(0)
    const circle = (radius: number): Step[] =>
      polygon(
        ...Array.from({ length: 90 }, (_, i): [number, number] => [
          radius * Math.cos((i * Math.PI) / 45),
          radius * Math.sin((i * Math.PI) / 45),
        ]),
      )
    const ring = (width: number): Step[] => [
      ...circle(12),
      ...circle(12 - width).map(({ type, values: [x, y] }) => ({
        type,
        values: x === undefined ? [] : [x, -y!],
      })),
    ]
    expect(drawField(ring(2), 6)!.lost).toBeLessThan(0.02)
    expect(drawField(ring(0.2), 6)!.lost).toBeGreaterThan(0.5)
  })

  it('is empty at its edges, and square when an engine needs it', () => {
    for (const square of [false, true]) {
      const { width, height, data, left, top } = drawField(box(3.2, -20.7, 9, 30), 6, square)!
      expect([width, height]).toEqual(square ? [37, 37] : [16, 37])
      expect([left <= 0, top]).toEqual([true, -24])
      // Next to a corner, a single channel can be bright there. The middle one never is.
      const edge = Array.from({ length: width }, (_, x) =>
        median(data[x * 3]!, data[x * 3 + 1]!, data[x * 3 + 2]!),
      )
      expect(Math.max(...edge)).toBeLessThan(12)
    }
    expect(drawField([], 6)).toBeUndefined()
  })
})

const off = { audio: false, video: false, fonts: false, models: false, images: false } as const
const uses = (query = 'text=AV&msdf', file = 'grotesk.woff2'): string =>
  `import font from './${file}?${query}'\nglobalThis.font = font`
const inFile: Record<'one', (extra?: Files) => Files> = {
  one: (extra) => ({ 'main.js': uses(), 'grotesk.woff2': latin, ...extra }),
}

/** Runs the scripts of a build, and returns what the import contains. */
async function fontIn(output: Output): Promise<TextFont> {
  const context = vm.createContext({
    document: { createElement: () => ({ relList: { supports: () => true } }) },
  })
  vm.runInContext(await output.scripts(), context)
  // As JSON, to get plain objects of this realm.
  const copy = (code: string): unknown =>
    JSON.parse(vm.runInContext(`JSON.stringify(${code})`, context) as string)
  const font = copy('font') as TextFont
  const has = (code: string): unknown => {
    try {
      return copy(code)
    } catch (error) {
      return error
    }
  }
  return Object.assign(font, { pixi: has('font.pixi'), playcanvas: has('font.playcanvas') })
}

const pagesOf = ({ files }: Output): string[] => files.filter((name) => /\.(?:png|webp|avif)$/.test(name))
const withFiles = { build: { assetsInlineLimit: 0 } }
const letterOf = ({ chars }: TextFont, char: string): TextFont['chars'][number] => {
  const letter = chars.find((one) => one.char === char)
  if (!letter) throw new Error(`no ${char}`)
  return letter
}

describe('the settings of an import', () => {
  it('have good defaults', () => {
    const { size, range, characters, axes } = parseRequest('msdf')
    expect({ size, range, axes }).toEqual({ size: 48, range: 6, axes: {} })
    // All letters of Turkish and its neighbors are there without a setting.
    const text = 'ABCÇDEFGĞHIİJKLMNOÖPRSŞTUÜVYZ abcçdefgğhıijklmnoöprsştuüvyz ÂâÎîÛû Əə ₺ ’“”–… ßẞ łŁ őŐ șȚ'
    for (const char of text) expect([char, characters!.includes(char.codePointAt(0)!)]).toEqual([char, true])
    expect(characters).toEqual(CHARACTERS['latin']!.toSorted((a, b) => a - b))
  })

  it('choose the size, the range, the characters and the axes', () => {
    const request = parseRequest(
      'size=64&range=10&characters=ascii,U%2B0416-0418,u+41&text=%C5%9F%26&weight=700&opsz=14&msdf',
    )
    expect(request).toMatchObject({ size: 64, range: 10, isChosen: true, axes: { wght: 700, opsz: 14 } })
    expect(request.characters).toEqual([...CHARACTERS['ascii']!, 0x15f, 0x416, 0x417, 0x418])
    expect(parseRequest('characters=all&msdf').characters).toBeUndefined()
    // A space is always there, and Vite adds its own names in dev.
    expect(parseRequest('text=1+1%&msdf&import&t=123').characters).toEqual([0x20, 0x25, 0x2b, 0x31])
    expect(parseRequest('size=128&msdf').range).toBe(16)
  })

  it('are checked', () => {
    const errors = {
      'size=8&msdf': '"size" has to be a whole number from 16 to 256, got "8"',
      'size=48px&msdf': 'got "48px"',
      'range=1&msdf': '"range" has to be a whole number from 2 to 48',
      'characters=latn&msdf': 'Did you mean "latin"?',
      'characters=U+0500-0400&msdf': '"U+0500-0400" is not a range of characters',
      'charcters=latin&msdf': 'there is no setting "charcters". Did you mean "characters"?',
      'wght=bold&msdf': '"wght" has to be a number, got "bold"',
    }
    for (const [query, message] of Object.entries(errors)) expect(() => parseRequest(query)).toThrow(message)
  })
})

describe('import font from "./font.ttf?msdf"', () => {
  it('has the letters of the font at their places', async () => {
    const query = 'text=AVğ. &msdf'
    const { build, messages } = await fixture(inFile.one({ 'main.js': uses(query) }), off)
    const output = await build(withFiles)
    expect(pagesOf(output).map((name) => name.replace(/-[\w-]{8}\./, '.'))).toEqual([
      'assets/grotesk-msdf.webp',
    ])
    const font = await fontIn(output)
    expect(font.pages).toEqual([`/${pagesOf(output)[0]}`])
    expect(font.info).toMatchObject({ face: 'grotesk', size: 48 })
    expect(font.distanceField).toEqual({ fieldType: 'msdf', distanceRange: 6 })
    expect(font.chars.map(({ char }) => char).join('')).toMatch(/^ \.AV/)

    const { data, info } = await sharp(await output.read(pagesOf(output)[0]!))
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect([info.width, info.height, info.channels]).toEqual([font.common.scaleW, font.common.scaleH, 3])
    const { letters } = await readLetters(latin, { size: 48, characters: [0x41, 0x56, 0x2e], axes: {} })
    for (const { code, outline, advance } of letters) {
      const letter = letterOf(font, String.fromCodePoint(code))
      const field = drawField(outline, 6)!
      expect(letter).toMatchObject({ id: code, width: field.width, height: field.height, page: 0, chnl: 15 })
      expect(letter.xadvance).toBeCloseTo(advance, 1)
      expect([letter.xoffset, letter.yoffset - font.common.base]).toEqual([
        field.left,
        expect.closeTo(field.top, 5),
      ])
      // Each pixel is exactly as we drew it, because a loss would move the outline.
      for (let row = 0; row < field.height; row++) {
        const start = ((letter.y + row) * info.width + letter.x) * 3
        const drawn = field.data.subarray(row * field.width * 3, (row + 1) * field.width * 3)
        expect(Buffer.compare(data.subarray(start, start + field.width * 3), drawn)).toBe(0)
      }
    }
    expect(messages.join('\n')).toMatch(
      /Letters {10}grotesk\.woff2: \d characters in \d+x\d+ pixels, [\d.]+ kB/,
    )
    expect(messages.join('\n')).toMatch(/Graphics memory/)
  })

  it('moves pairs of letters together, in the format of each engine', async () => {
    const files = inFile.one({ 'package.json': '{"dependencies":{"playcanvas":"2","pixi.js":"8"}}' })
    const font = await fontIn(await (await fixture(files, off)).build(withFiles))
    const [first, second] = [letterOf(font, 'A'), letterOf(font, 'V')]
    const pair = font.kernings.find((one) => one.first === first.id && one.second === second.id)!
    expect(pair.amount).toBeLessThan(-1)

    // PixiJS reads it from the second letter, in units that are eight times smaller.
    const source = new TextureSource({
      width: font.common.scaleW,
      height: font.common.scaleH,
      resolution: 1 / 8,
    })
    const bitmap = new BitmapFont({ data: font.pixi.data as never, textures: [new Texture({ source })] })
    const { V } = bitmap.chars
    expect(V!.kerning['A']! / 8).toBeCloseTo(pair.amount, 5)
    expect(V!.xAdvance / 8).toBeCloseTo(second.xadvance, 5)
    const { x, y, width, height } = V!.texture!.frame
    expect([x, y, width, height].map((value) => value / 8)).toEqual([
      second.x,
      second.y,
      second.width,
      second.height,
    ])
    // It puts letters into the middle of a line that is higher than they are.
    expect(V!.yOffset / 8).toBeCloseTo(second.yoffset - (font.common.lineHeight - 48) / 2, 5)
    expect(bitmap.distanceField).toEqual({ type: 'msdf', range: 48 })
    expect(bitmap.fontMetrics.fontSize).toBe(48 * 8)

    // PlayCanvas counts in a size of 32, and only draws square places.
    const canvas = font.playcanvas as {
      chars: Record<string, Record<string, number>>
      kerning: Record<number, Record<number, number>>
      info: { maps: unknown[] }
    }
    expect(canvas.kerning[first.id]![second.id]! * 1.5).toBeCloseTo(pair.amount, 5)
    expect(canvas.chars['V']!['xadvance']! * 1.5).toBeCloseTo(second.xadvance, 5)
    // The quad of a V ends a little below the line on which it stands.
    expect(canvas.chars['V']!['yoffset']! * 1.5).toBeCloseTo(
      second.yoffset + second.height - font.common.base,
      5,
    )
    expect(canvas.chars['V']!['yoffset']).toBeGreaterThan(1)
    expect(canvas.info.maps).toEqual([{ width: font.common.scaleW, height: font.common.scaleH }])
    for (const { width: w, height: h } of font.chars) expect(w).toBe(h)
  })

  it('only makes the places square for PlayCanvas', async () => {
    const font = await fontIn(await (await fixture(inFile.one(), off)).build())
    const { width, height } = letterOf(font, 'V')
    expect(width).not.toBe(height)
    expect(String(font.playcanvas)).toContain('Set its option "engine" to "playcanvas"')
  })

  it('names characters that the font does not have', async () => {
    const chosen = await fixture(inFile.one({ 'main.js': uses('text=Şişli&msdf') }), off)
    await chosen.build()
    expect(chosen.messages.join('\n')).toContain('grotesk.woff2 has no Ş ş. Texts lose these characters.')
    // Without a choice, it is a line in the report.
    const usual = await fixture(inFile.one({ 'main.js': uses('msdf') }), off)
    const font = await fontIn(await usual.build())
    expect(font.chars.length).toBeGreaterThan(180)
    expect(usual.messages.join('\n')).not.toContain('Texts lose')
    expect(usual.messages.join('\n')).toMatch(/the font has no .*Ğ.* and \d+ others/)
    const other = await fixture({ 'main.js': uses('text=Şş&msdf'), 'grotesk.woff2': extended }, off)
    expect((await fontIn(await other.build())).chars.map(({ char }) => char)).toContain('ş')
  }, 60_000)

  it('gives the same files in each build, and keeps its work in the cache', async () => {
    const [first, second] = [await fixture(inFile.one(), off), await fixture(inFile.one(), off)]
    const outputs = [
      await first.build(withFiles),
      await second.build(withFiles),
      await first.build(withFiles),
    ]
    for (const output of outputs) {
      expect(output.files).toEqual(outputs[0]!.files)
      for (const name of output.files) expect(await output.read(name)).toEqual(await outputs[0]!.read(name))
    }
    // TTF and WOFF2 have the same letters.
    const plain = { 'main.js': uses('text=AV&msdf', 'grotesk.ttf'), 'grotesk.ttf': await decompress(latin) }
    const { data, info } = await sharp(
      await (await (await fixture(plain, off)).build(withFiles)).read(/webp$/),
    )
      .raw()
      .toBuffer({ resolveWithObject: true })
    const before = await sharp(await outputs[0]!.read(/webp$/))
      .raw()
      .toBuffer({ resolveWithObject: true })
    expect([data, info.width]).toEqual([before.data, before.info.width])
  })

  it('finishes what an interrupted build has left in the cache', async () => {
    const site = await fixture({
      'inter.woff2': latin,
      'main.js': `import font from './inter.woff2?characters=ascii&size=16&msdf'\nconsole.log(font)`,
    })
    const first = await site.build()
    const cache = path.join(site.root, 'node_modules/.cache/squeezekit')
    const names = await readdir(cache, { recursive: true })
    const page = names.find((name) => name.endsWith('-msdf.png'))!
    for (const name of ['about.json', path.basename(page)]) {
      await rm(path.join(cache, path.dirname(page), name))
      const again = await site.build()
      expect(again.files).toEqual(first.files)
    }
  })

  it('stays exact with all options for textures', async () => {
    const [one, ...others] = await Promise.all(
      [
        off,
        { ...off, textures: { smallScreens: true, maxSize: 1024 } },
        { ...off, textures: false },
        { ...off, textures: { exclude: '**/*.woff2' } },
      ].map(async (options: GameOptions) => {
        const output = await (await fixture(inFile.one(), options)).build(withFiles)
        expect(pagesOf(output)).toHaveLength(1)
        return {
          output,
          pixels: await sharp(await output.read(pagesOf(output)[0]!))
            .raw()
            .toBuffer(),
        }
      }),
    )
    for (const { pixels } of others) expect(pixels).toEqual(one!.pixels)
    expect([one!, ...others].map(({ output }) => path.extname(pagesOf(output)[0]!))).toEqual([
      '.webp',
      '.webp',
      '.png',
      '.png',
    ])
  })

  it('works with squeezeGame() twice, with several outputs and on a server', async () => {
    const { build, root } = await fixture(inFile.one(), [off, off])
    const usual = await (await fixture(inFile.one(), off)).build(withFiles)
    const twice = await build(withFiles)
    expect(pagesOf(twice)).toEqual(pagesOf(usual))
    const output = ['es', 'cjs'].map((format) => ({ format, dir: path.join(root, 'both', format) }) as never)
    const both = await build({ build: { ...withFiles.build, outDir: 'both', rolldownOptions: { output } } })
    expect(pagesOf(both).map((name) => name.replace(/^(?:es|cjs)\//, ''))).toEqual([
      ...pagesOf(usual),
      ...pagesOf(usual),
    ])
    await viteBuild({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [squeezeGame(off)],
      build: {
        ...withFiles.build,
        ssr: 'main.js',
        outDir: 'server',
        rolldownOptions: { output: { entryFileNames: 'main.js' } },
      },
    })
    expect(await readFile(path.join(root, 'server/main.js'), 'utf8')).toContain(`"/${pagesOf(usual)[0]}"`)
  })

  it('works next to the options for fonts, which leave its import alone', async () => {
    const css = `@font-face { font-family: Grotesk; src: url(./grotesk.woff2) } body { font-family: Grotesk }`
    const files = inFile.one({ 'main.js': `import './style.css'\n${uses()}`, 'style.css': css })
    const { build } = await fixture(files, { ...off, fonts: {} })
    const output = await build(withFiles)
    expect(output.files.filter((name) => name.endsWith('.woff2')).length).toBeGreaterThan(0)
    expect((await fontIn(output)).chars.map(({ char }) => char)).toEqual([' ', 'A', 'V'])
  })

  it('finds fonts in packages and behind an alias', async () => {
    const files = {
      'node_modules/some-font/package.json': '{"name":"some-font","version":"1.0.0"}',
      'node_modules/some-font/files/a.woff2': latin,
      'main.js': `import one from 'some-font/files/a.woff2?text=A&msdf'; import two from '@/a.woff2?text=A&msdf'; globalThis.font = one; globalThis.two = two`,
    }
    const { build, root } = await fixture(files, off)
    const alias = { '@': path.join(root, 'node_modules/some-font/files') }
    const output = await build({ ...withFiles, resolve: { alias } })
    expect(pagesOf(output)).toHaveLength(1)
    expect((await fontIn(output)).chars).toHaveLength(2)
  })

  it('explains what is wrong with a font', async () => {
    const cases: [query: string, message: RegExp, file?: string | Uint8Array][] = [
      ['slnt=5&msdf', /grotesk\.woff2: it has no setting "slnt", because it can only change wght\./],
      ['weight=1000&msdf', /"wght" has to be between 400 and 900, got 1000\./],
      [
        'size=256&characters=all&msdf',
        /letters do not fit on a texture with 512x512 pixels\. Use a smaller "size"/,
      ],
      ['msdf', /it is not a TTF, OTF or WOFF2 file\./, 'hello'],
      ['msdf', /it is broken\./, latin.subarray(0, 900)],
    ]
    for (const [query, message, file = latin] of cases) {
      const { build } = await fixture(
        { 'main.js': uses(query), 'grotesk.woff2': file },
        { ...off, textures: { maxSize: 512 } },
      )
      await expect(build()).rejects.toThrow(
        expect.objectContaining({ message: expect.stringMatching(message) }),
      )
    }
  }, 60_000)

  it('warns when the font itself says that it cannot be embedded', async () => {
    const font = Buffer.from(await decompress(latin))
    const table = font.readUInt32BE(font.indexOf('OS/2') + 8)
    font.writeUInt16BE(2, table + 8)
    const { build, messages } = await fixture(
      { 'main.js': uses('text=A&msdf', 'grotesk.ttf'), 'grotesk.ttf': font },
      off,
    )
    await build()
    expect(messages.join('\n')).toContain('grotesk.ttf says that its license does not allow to embed it')
  })

  it('warns about letters that need others', async () => {
    const files = inFile.one({ 'main.js': uses('text=e%CC%81&msdf') })
    const marks = await fixture(files, off)
    await marks.build()
    expect(marks.messages.join('\n')).toMatch(/engines do not join letters, so texts with .+ look wrong/)
  })

  it('still works when the plugin is turned off', async () => {
    process.env['SQUEEZEKIT_GAME_DISABLE'] = '1'
    try {
      const { build, messages } = await fixture(inFile.one(), off)
      const output = await build(withFiles)
      expect(pagesOf(output).map((name) => path.extname(name))).toEqual(['.png'])
      expect((await fontIn(output)).chars).toHaveLength(3)
      expect(messages.join('\n')).not.toContain('Letters')
    } finally {
      delete process.env['SQUEEZEKIT_GAME_DISABLE']
    }
  })
})

describe('letters in a worker', () => {
  const files = (): Files => ({
    'main.js': `new Worker(new URL('./game.js', import.meta.url), { type: 'module' })`,
    'game.js': uses(),
    'grotesk.woff2': latin,
  })

  it('are the same as in the page', async () => {
    const output = await (await fixture(files(), off)).build({ ...withFiles, worker: { format: 'es' } })
    const usual = await (await fixture(inFile.one(), off)).build(withFiles)
    expect(pagesOf(output)).toEqual(pagesOf(usual))
    expect(await output.text(/assets\/game-/)).toContain(pagesOf(output)[0])
  })

  it('work when squeezeGame() is used twice', async () => {
    const output = await (
      await fixture(files(), [off, off])
    ).build({ ...withFiles, worker: { format: 'es' } })
    expect(pagesOf(output)).toHaveLength(1)
  })

  it('stop the build when an inlined worker could not load them', async () => {
    const inlined = { 'main.js': `import Game from './game.js?worker&inline'; new Game()` }
    const { build } = await fixture({ ...files(), ...inlined }, off)
    await expect(build(withFiles)).rejects.toThrow(/game\.js is a part of another script.*grotesk\.woff2/)
    // The font itself is not a page.
    const plain = `import font from './grotesk.woff2?url'; console.log(font)`
    const { build: other } = await fixture(
      { ...files(), ...inlined, 'game.js': plain },
      { ...off, fonts: {} },
    )
    await expect(other(withFiles)).resolves.toBeDefined()
  })
})

describe('the dev server', () => {
  const load = async (server: ViteDevServer, query = 'text=AV&msdf'): Promise<TextFont> =>
    ((await server.ssrLoadModule(`/grotesk.woff2?${query}`)) as { default: TextFont }).default

  it('draws letters, says what is missing, and follows a font that changes', async () => {
    const { root } = await fixture(inFile.one())
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: path.join(root, 'node_modules/.vite'),
      server: { middlewareMode: true, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [squeezeGame(off)],
    })
    const warnings: string[] = []
    server.config.logger.warn = (message) => void warnings.push(message)
    try {
      const font = await load(server)
      expect(font.pages[0]).toMatch(
        /^\/node_modules\/\.cache\/squeezekit\/game\/[\da-f]{16}\/grotesk-msdf\.png$/,
      )
      const { width } = await sharp(await readFile(path.join(root, font.pages[0]))).metadata()
      expect(width).toBe(font.common.scaleW)
      const script = await server.transformRequest('/main.js')
      expect(script!.code).toContain('/grotesk.woff2?import&text=AV&msdf')
      await load(server, 'text=Ş&msdf')
      expect(warnings.join('\n')).toContain('grotesk.woff2 has no Ş')
      await writeFile(path.join(root, 'grotesk.woff2'), extended)
      for (let i = 0; i < 100 && (await load(server)).chars.length > 1; i++)
        await new Promise((resolve) => setTimeout(resolve, 100))
      expect((await load(server, 'text=Ş&msdf')).chars.map(({ char }) => char)).toContain('Ş')
    } finally {
      await server.close()
    }
  }, 30_000)
})
