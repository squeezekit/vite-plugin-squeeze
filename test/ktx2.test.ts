import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'
import { describe, expect, it } from 'vite-plus/test'
import { ENGINES } from '../src/engines.ts'
import { measureKtx2, shrinkKtx2 } from '../src/ktx2.ts'
import { fixture } from './helpers.ts'

interface Container {
  levels: { levelData: Uint8Array; uncompressedByteLength: number }[]
  supercompressionScheme: number
  keyValue: Record<string, unknown>
}

/** The parser of three.js has no types. */
const THREE = path.join(import.meta.dirname, '../node_modules/three/examples/jsm')
const parser = (await import(pathToFileURL(path.join(THREE, 'libs/ktx-parse.module.js')).href)) as Record<
  string,
  unknown
> & { read(file: Uint8Array): Container }

const RGBA8 = 37
const UASTC = 166

interface Drawn {
  format?: number
  model?: number
  /** 0 for none, 1 for BasisLZ and 2 for Zstandard. */
  packing?: number
  level?: number
  metadata?: Record<string, string>
  size?: number
  faces?: number
}

/** The pixels of one level: a pattern with some noise, so that the files do not get tiny. */
const pixelsOf = (size: number, faces: number): Buffer => {
  const noise = (i: number): number => (Math.imul(i, 0x9e3779b1) >>> 25) & 7
  const length = size * size * 4 * faces
  return Buffer.from(Uint8Array.from({ length }, (_, i) => (i >> 6) * 8 + noise(i)))
}

/** Writes a KTX2 file with all smaller versions, like the tools of Khronos. */
function ktx2(drawn: Drawn = {}): Buffer {
  const { format = RGBA8, model = 1, packing = 0, level = 3, size = 64, faces = 1 } = drawn
  const { metadata = { KTXorientation: 'rd', KTXwriter: 'a test' } } = drawn
  const levels: Buffer[] = []
  for (let side = size; side >= 1; side >>= 1) levels.push(pixelsOf(side, faces))
  const description = Buffer.alloc(44)
  description.writeUInt32LE(44, 0)
  description.writeUInt32LE((40 << 16) | 2, 8)
  description.set([model, 1, 1, 0, 0, 0, 0, 0, 4], 12)
  const pairs = Object.entries(metadata).map(([key, value]) => {
    const text = Buffer.from(`${key}\0${value}\0`)
    const pair = Buffer.alloc(4 + Math.ceil(text.length / 4) * 4)
    pair.writeUInt32LE(text.length)
    text.copy(pair, 4)
    return pair
  })
  const text = Buffer.concat(pairs)
  const head = Buffer.alloc(80 + levels.length * 24)
  head.write('\xabKTX 20\xbb\r\n\x1a\n', 'latin1')
  const start = head.length + description.length
  const numbers = [format, 1, size, size, 0, 0, faces, levels.length, packing, head.length, 44]
  for (const [i, number] of [...numbers, text.length > 0 ? start : 0, text.length].entries()) {
    head.writeUInt32LE(number, 12 + i * 4)
  }
  const parts: Buffer[] = [head, description, text]
  let offset = start + text.length
  for (const [i, pixels] of [...levels.entries()].toReversed()) {
    const params = { [constants.ZSTD_c_compressionLevel]: level }
    const data = packing === 2 ? zstdCompressSync(pixels, { params }) : pixels
    const space = packing === 0 ? -offset & 15 : 0
    parts.push(Buffer.alloc(space), data)
    offset += space
    for (const [j, number] of [offset, data.length, pixels.length].entries()) {
      head.writeBigUInt64LE(BigInt(number), 80 + i * 24 + j * 8)
    }
    offset += data.length
  }
  return Buffer.concat(parts)
}

/** What an engine gets, read by the parser of three.js. */
function open(file: Uint8Array) {
  const { levels, supercompressionScheme, keyValue, ...others } = parser.read(file)
  const pixels = levels.map(({ levelData, uncompressedByteLength }) => {
    const data = supercompressionScheme === 2 ? zstdDecompressSync(levelData) : Buffer.from(levelData)
    expect(data.length).toBe(uncompressedByteLength)
    return data.toString('base64')
  })
  return { packing: supercompressionScheme, metadata: keyValue, pixels, others }
}

const reasonFor = (file: Uint8Array, formats: readonly number[] = [0, RGBA8]): Promise<string> =>
  shrinkKtx2(file, formats).then(
    () => 'smaller',
    (error: Error) => error.message,
  )

describe('KTX2 files', () => {
  it('packs a file with Zstandard, and keeps all pixels', async () => {
    for (const drawn of [{}, { format: 0, model: UASTC }, { faces: 6 }, { metadata: {} }]) {
      const original = ktx2(drawn)
      const smaller = await shrinkKtx2(original, [0, RGBA8])
      expect(smaller.length).toBeLessThan(original.length / 2)
      const [before, after] = [open(original), open(smaller)]
      expect(after.pixels).toEqual(before.pixels)
      expect(after.others).toEqual(before.others)
      expect([before.packing, after.packing]).toEqual([0, 2])
    }
  })

  it('packs a file again that another tool packed fast', async () => {
    const original = ktx2({ packing: 2, level: -50 })
    // It works for every engine, because the original already needed Zstandard.
    const smaller = await shrinkKtx2(original, [])
    expect(smaller.length).toBeLessThan(original.length * 0.9)
    expect(open(smaller).pixels).toEqual(open(original).pixels)
  })

  it('writes what the format and PlayCanvas want', async () => {
    const metadata = { KTXorientation: 'ru', KTXwriter: 'toktx', KTXwriterScParams: '--uastc' }
    const smaller = Buffer.from(await shrinkKtx2(ktx2({ metadata }), [RGBA8]))
    expect(open(smaller).metadata).toEqual({ KTXorientation: 'ru', KTXwriter: 'SqueezeKit' })
    const without = Buffer.from(await shrinkKtx2(ktx2({ metadata: {} }), [RGBA8]))
    for (const file of [smaller, without]) {
      // The metadata starts where the description ends.
      expect(file.readUInt32LE(56)).toBe(file.readUInt32LE(48) + file.readUInt32LE(52))
      // The smallest level is the first one, and there is nothing between them.
      const places = Array.from({ length: 7 }, (_, i) => Number(file.readBigUInt64LE(80 + i * 24)))
      const lengths = Array.from({ length: 7 }, (_, i) => Number(file.readBigUInt64LE(88 + i * 24)))
      expect(places[6]).toBe(file.readUInt32LE(56) + file.readUInt32LE(60))
      for (let i = 6; i > 0; i--) expect(places[i - 1]).toBe(places[i]! + lengths[i]!)
      expect(places[0]! + lengths[0]!).toBe(file.length)
      // Decoders reserve the memory by the size in the frame.
      expect(file.readUInt32LE(places[0])).toBe(0xfd2fb528)
      expect(file.readUInt8(places[0]! + 4) >> 6).toBeGreaterThan(0)
    }
  })

  it('gives the same bytes again', async () => {
    const original = ktx2()
    expect(await shrinkKtx2(original, [RGBA8])).toEqual(await shrinkKtx2(original, [RGBA8]))
  })

  it('keeps files that would not get smaller, or that nobody could open', async () => {
    expect(await reasonFor(ktx2({ packing: 1, format: 0, model: 163 }))).toContain('ETC1S')
    expect(await reasonFor(ktx2({ packing: 3 }))).toContain('not known')
    expect(await reasonFor(ktx2({ format: 145 }))).toContain('no engine')
    // Basis Universal has newer kinds of blocks.
    expect(await reasonFor(ktx2({ format: 0, model: 170 }))).toContain('no engine')
    expect(await reasonFor(await shrinkKtx2(ktx2(), [RGBA8]))).toContain('cannot get much smaller')
  })

  it('keeps broken files', async () => {
    const good = ktx2({ packing: 2 })
    const change = (edit: (file: Buffer) => void): Buffer => {
      const file = Buffer.from(good)
      edit(file)
      return file
    }
    const broken = [
      Buffer.from('this is not a texture'),
      Buffer.alloc(200),
      good.subarray(0, 90),
      good.subarray(0, good.length - 5),
      change((file) => file.writeUInt32LE(4_000_000_000, 40)),
      change((file) => file.writeUInt32LE(3, Number(file.readUInt32LE(56)))),
      change((file) => file.fill(7, good.length - 40)),
      change((file) => file.writeBigUInt64LE(12n, 96)),
      change((file) => file.writeBigUInt64LE(8n, 72)),
    ]
    for (const file of broken) expect(await reasonFor(file)).toMatch(/^it cannot be read: /)
    const other = ktx2()
    other.writeBigUInt64LE(12n, 96)
    expect(await reasonFor(other)).toMatch(/^it cannot be read: /)
  })
})

const three = JSON.stringify({ dependencies: { three: '1' } })
const main = `
  import a from './a.ktx2?url'
  const b = new URL('./b.ktx2', import.meta.url).href
  console.log(a, b, import.meta.glob('./all/*.ktx2', { query: '?url', eager: true }))
  new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })`
const files = {
  'package.json': three,
  'main.js': main,
  'worker.js': `import d from './d.ktx2?url'; console.log(d)`,
  'a.ktx2': ktx2(),
  'b.ktx2': ktx2({ format: 0, model: UASTC }),
  'all/c.ktx2': ktx2({ packing: 2, level: -50, size: 128 }),
  'd.ktx2': ktx2({ faces: 6 }),
  'public/sky/e.ktx2': ktx2({ size: 128 }),
}

describe('KTX2 files of a game', () => {
  it('get smaller, no matter how the game loads them', async () => {
    const { build, messages, root } = await fixture(files, { report: 'verbose' })
    const { files: names, read: readOutput } = await build()
    const sizes = Object.entries(files).filter(([name]) => name.endsWith('.ktx2'))
    expect(names.filter((name) => name.endsWith('.ktx2'))).toHaveLength(5)
    for (const [name, original] of sizes) {
      const { name: stem } = path.parse(name)
      const output = await readOutput(new RegExp(`(?:^|/)${stem}[^/]*\\.ktx2$`))
      expect(output.length, name).toBeLessThan(original.length * 0.9)
      expect(open(output).pixels).toEqual(open(original as Buffer).pixels)
    }
    expect(names).toContain('sky/e.ktx2')
    const text = messages.join('\n')
    expect(text).toMatch(/Textures {9}5 files from scripts.*5 created/)
    expect(text).toMatch(/ sky\/e\.ktx2|public\/sky\/e\.ktx2 {2}.* the same pixels/)
    // On the graphics card, it needs the same memory as before.
    expect(text).toMatch(/a\.ktx2 {2}21\.8 kB, 64x64\n/)
    expect(text).toMatch(/d\.ktx2 {2}131\.1 kB, 64x64, 6 images/)
    // The next build takes them from the cache, and gives the same names.
    const again = await build()
    expect(again.files).toEqual(names)
    expect(messages.join('\n')).toContain('0 created, 5 from cache')
    expect((await stat(path.join(root, 'a.ktx2'))).size).toBe(files['a.ktx2'].length)
  })

  it('only get Zstandard when an engine can open them', async () => {
    const smaller = async (dependencies: object, options = {}): Promise<string[]> => {
      const { build } = await fixture({ ...files, 'package.json': JSON.stringify({ dependencies }) }, options)
      const { files: names, read: readOutput } = await build()
      const found: string[] = []
      for (const name of names.filter((one) => one.endsWith('.ktx2'))) {
        const [, stem] = /([a-e])[^/]*$/.exec(name)!
        const original = Object.entries(files).find(([one]) => one.endsWith(`${stem}.ktx2`))![1]
        if ((await readOutput(name)).length < original.length) found.push(stem!)
      }
      return found.toSorted()
    }
    expect(await smaller({ three: '1' })).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(await smaller({ 'pixi.js': '8' })).toEqual(['a', 'b', 'c', 'd', 'e'])
    // PlayCanvas only opens Basis Universal.
    expect(await smaller({ playcanvas: '2' })).toEqual(['b', 'c'])
    expect(await smaller({})).toEqual(['c'])
    expect(await smaller({}, { engine: 'babylon' })).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(await smaller({ three: '1' }, { textures: { exclude: ['**/a.ktx2', '**/e.ktx2'] } })).toEqual([
      'b',
      'c',
      'd',
    ])
    expect(await smaller({ three: '1' }, { textures: false })).toEqual([])
  })

  it('stay as they are when they are broken, and the build goes on', async () => {
    const { build, messages } = await fixture(
      {
        'package.json': three,
        'main.js': `import a from './a.ktx2?url'; console.log(a)`,
        'a.ktx2': Buffer.alloc(9000, 'x'),
        'public/b.ktx2': ktx2().subarray(0, 9000),
      },
      { report: 'verbose' },
    )
    const { read: readOutput } = await build()
    expect((await readOutput(/a-.*\.ktx2$/)).equals(Buffer.alloc(9000, 'x'))).toBe(true)
    expect((await readOutput('b.ktx2')).length).toBe(9000)
    const text = messages.join('\n')
    expect(text).toContain('skipped a.ktx2: it cannot be read: it is not a KTX2 file')
    expect(text).toContain('skipped public/b.ktx2: it cannot be read: it ends too early')
  })

  it('knows what a file needs on the graphics card', () => {
    const levels = [64, 32, 16, 8, 4, 2, 1]
    const sum = (bytesOf: (side: number) => number): number =>
      levels.reduce((total, side) => total + bytesOf(side), 0)
    const raw = sum((side) => side * side * 4)
    expect(measureKtx2(ktx2())).toEqual({ width: 64, height: 64, memory: raw, images: 1 })
    expect(measureKtx2(ktx2({ packing: 2, faces: 6 }))).toMatchObject({ memory: raw * 6, images: 6 })
    // Files with ETC1S do not say how large they get. Most cards store a block in 16 bytes.
    const etc1s = ktx2({ packing: 1, format: 0, model: 163 })
    for (let i = 0; i < levels.length; i++) etc1s.writeBigUInt64LE(0n, 96 + i * 24)
    expect(measureKtx2(etc1s)?.memory).toBe(sum((side) => Math.ceil(side / 4) ** 2 * 16))
    expect(measureKtx2(Buffer.alloc(200))).toBeUndefined()
    expect(measureKtx2(ktx2().subarray(0, 100))).toBeUndefined()
  })

  it('knows the same formats as three.js', async () => {
    const loader = await readFile(path.join(THREE, 'loaders/KTX2Loader.js'), 'utf8')
    const map = loader.slice(loader.indexOf('const FORMAT_MAP'), loader.indexOf('const TYPE_MAP'))
    const formats = [...map.matchAll(/\[ (VK_\w+) \]/g)].map(([, name]) => parser[name!])
    expect(formats.length).toBeGreaterThan(40)
    expect(new Set([0, ...formats])).toEqual(new Set(ENGINES.three.ktx2))
  })
})
