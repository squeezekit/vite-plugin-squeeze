import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import { Spritesheet, Texture, TextureSource } from 'pixi.js'
import sharp from 'sharp'
import { build as viteBuild, createServer, type InlineConfig, type ViteDevServer } from 'vite'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type atlasType from './any-folder?atlas'
import type { AtlasPage } from './any-folder?atlas'
import { squeezeGame, type GameOptions } from '../src/index.ts'
import { LIST_ID, shortName } from '../src/list.ts'
import { draw, ground, normals, png, sprite } from './drawing.ts'
import { fixture, page, type Files, type Output } from './helpers.ts'

type Atlas = typeof atlasType

const off = { audio: false, video: false, fonts: false, models: false, images: false } as const
/** Without any loss, so that pixels can be compared. */
const exact: GameOptions = { ...off, textures: { data: '**' } }
const uses = (folder = './tiles'): string => `import atlas from '${folder}?atlas'\nglobalThis.atlas = atlas`

/** Runs the scripts of a build, and returns what the import contains. */
async function atlasIn(output: Output, devicePixelRatio?: number): Promise<Atlas> {
  const element = { relList: { supports: () => true } }
  const context = vm.createContext({ devicePixelRatio, document: { createElement: () => element } })
  vm.runInContext(await output.scripts(), context)
  // As JSON, to get plain objects of this realm.
  return JSON.parse(vm.runInContext('JSON.stringify(atlas)', context) as string) as Atlas
}

interface Picture {
  data: Buffer
  width: number
  height: number
}

async function pictureOf(file: Uint8Array): Promise<Picture> {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

const inside = (value: number, size: number): number => Math.max(0, Math.min(size - 1, value))
/** Outside of a picture, engines show its last pixels. */
const at = ({ data, width, height }: Picture, x: number, y: number): number[] => {
  const start = (inside(y, height) * width + inside(x, width)) * 4
  return [...data.subarray(start, start + 4)]
}

/** The file of a page, also when it is a part of the script. */
const fileOf = (output: Output, { image }: AtlasPage): Promise<Buffer> =>
  image.startsWith('data:')
    ? Promise.resolve(Buffer.from(image.split(',')[1]!, 'base64'))
    : output.read(image.replace(/^\//, ''))

/** Each sprite has to be there as it was, with two of its own pixels around it. */
async function expectSame(output: Output, atlas: Atlas, files: Record<string, Uint8Array>): Promise<void> {
  const found: string[] = []
  for (const one of atlas.pages) {
    const texture = await pictureOf(await fileOf(output, one))
    expect(one.meta.size).toEqual({ w: texture.width, h: texture.height })
    for (const [name, { frame, spriteSourceSize, sourceSize, trimmed, rotated }] of Object.entries(
      one.frames,
    )) {
      found.push(name)
      const original = await pictureOf(files[name]!)
      expect([name, sourceSize]).toEqual([name, { w: original.width, h: original.height }])
      expect([spriteSourceSize.w, spriteSourceSize.h, rotated]).toEqual([frame.w, frame.h, false])
      expect(trimmed).toBe(frame.w !== sourceSize.w || frame.h !== sourceSize.h)
      expect(Math.min(frame.x, frame.y)).toBeGreaterThanOrEqual(2)
      let wrong = 0
      for (let y = -2; y < frame.h + 2; y++) {
        for (let x = -2; x < frame.w + 2; x++) {
          const before = at(original, spriteSourceSize.x + x, spriteSourceSize.y + y)
          if (String(before) !== String(at(texture, frame.x + x, frame.y + y))) wrong++
        }
      }
      expect([name, wrong]).toEqual([name, 0])
      // Everything that was cut off was transparent.
      for (let y = 0; y < original.height; y++) {
        for (let x = 0; x < original.width; x++) {
          const [left, top] = [x - spriteSourceSize.x, y - spriteSourceSize.y]
          if (left >= 0 && top >= 0 && left < frame.w && top < frame.h) continue
          if (at(original, x, y)[3] !== 0) wrong++
        }
      }
      expect([name, wrong]).toEqual([name, 0])
    }
  }
  expect(found.toSorted()).toEqual(Object.keys(files).toSorted())
}

const solid = (width: number, height: number, color: number[]): Promise<Buffer> =>
  png(width, height, () => color)

let sprites: Record<string, Buffer>
let photo: Buffer
beforeAll(async () => {
  photo = await png(160, 160, ground)
  sprites = {
    'ball.png': await png(64, 64, sprite(64)),
    'ground.png': await png(33, 47, ground),
    'red.png': await solid(17, 23, [255, 0, 0, 255]),
    'dot.png': await solid(1, 1, [0, 255, 0, 255]),
    'empty.png': await solid(40, 30, [0, 0, 0, 0]),
    // Much empty space, and transparent pixels with another color.
    'far away.png': await png(120, 90, (x, y) =>
      Math.hypot(x - 84, y - 32) < 9 ? [20, 40, 250, 255] : [255, 255, 255, 0],
    ),
    // It touches two edges of its image.
    'corner.png': await png(61, 61, (x, y) => (x > 40 && y > 37 ? [200, 0, 90, 255] : [0, 0, 0, 0])),
    'walk/01.png': await solid(12, 30, [0, 0, 255, 255]),
    'walk/deep/01.png': await solid(12, 31, [0, 200, 255, 255]),
  }
})
const inFolder = (folder = 'tiles', files: Record<string, Uint8Array> = sprites): Files =>
  Object.fromEntries(Object.entries(files).map(([name, file]) => [`${folder}/${name}`, file]))
const images = ({ files }: Output): string[] => files.filter((name) => /\.(?:png|webp|avif)$/.test(name))
const kinds = (output: Output): string[] =>
  images(output).map((name) => name.replace(/-[\w-]{8}\./, '.').replace('assets/', ''))

describe('an atlas', () => {
  it('contains all images of a folder as they were', async () => {
    const { build, messages } = await fixture(
      { 'main.js': uses(), ...inFolder(), 'tiles/notes.txt': 'hello', 'tiles/.hidden.png': 'no image' },
      { ...exact, report: 'verbose' },
    )
    const output = await build({ build: { assetsInlineLimit: 0 } })
    expect(kinds(output)).toEqual(['tiles.webp'])
    const atlas = await atlasIn(output)
    await expectSame(output, atlas, sprites)
    expect(Object.keys(atlas.pages[0]!.frames)).toEqual(Object.keys(sprites).toSorted())
    expect(atlas.pages[0]!.meta).toEqual({
      image: `/${images(output)[0]}`,
      format: 'RGBA8888',
      size: atlas.pages[0]!.meta.size,
      scale: 1,
    })
    const text = messages.join('\n')
    expect(text).toMatch(/Atlases {10}9 images in 1 file, [\d.]+ kB -> [\d.]+ k?B/)
    expect(text).toMatch(/ {4}tiles {2}9 images: \d+x\d+, \d+% full/)
    expect(text).toMatch(/Graphics memory .*: 1 texture /)
    expect(text).not.toContain('from scripts')
  })

  it('gives PixiJS the same sizes as single files', async () => {
    const output = await (await fixture({ 'main.js': uses(), ...inFolder() }, exact)).build()
    const [one] = (await atlasIn(output)).pages
    const { w, h } = one!.meta.size
    const sheet = new Spritesheet(new Texture({ source: new TextureSource({ width: w, height: h }) }), one!)
    const textures = await sheet.parse()
    for (const [name, file] of Object.entries(sprites)) {
      const { width, height } = await sharp(file).metadata()
      expect([name, textures[name]!.width, textures[name]!.height]).toEqual([name, width, height])
    }
    const { trim } = textures['far away.png']!
    expect([trim!.x, trim!.y, trim!.width, trim!.height]).toEqual([74, 22, 20, 20])
  })

  it('has a form for the multi atlas of Phaser', async () => {
    const files = { 'main.js': uses(), ...inFolder() }
    const output = await (await fixture(files, { ...off, textures: { data: '**', maxSize: 80 } })).build()
    const { pages, textures } = await atlasIn(output)
    expect(pages.length).toBeGreaterThan(1)
    expect(textures).toEqual(pages.map(({ meta, frames }) => ({ ...meta, frames: Object.values(frames) })))
    for (const { frames } of pages) {
      expect(Object.values(frames).map(({ filename }) => filename)).toEqual(Object.keys(frames))
    }
  })

  it('stores images that look the same once', async () => {
    const red = await solid(40, 40, [255, 0, 0, 255])
    const files = {
      'a.png': red,
      // Another file with the same pixels.
      'b.png': await sharp(red).png({ palette: true }).toBuffer(),
      'c.png': await solid(40, 40, [254, 0, 0, 255]),
      // The same picture, somewhere else in a larger image.
      'far.png': await png(200, 90, (x, y) =>
        x > 99 && x < 120 && y > 19 && y < 40 ? [9, 9, 9, 255] : [0, 0, 0, 0],
      ),
      'near.png': await png(90, 200, (x, y) =>
        x > 59 && x < 80 && y > 9 && y < 30 ? [9, 9, 9, 255] : [0, 0, 0, 0],
      ),
    }
    const { build, messages } = await fixture(
      { 'main.js': uses(), ...inFolder('tiles', files) },
      { ...exact, report: 'verbose' },
    )
    const output = await build()
    const atlas = await atlasIn(output)
    await expectSame(output, atlas, files)
    const { frames } = atlas.pages[0]!
    expect(frames['a.png']!.frame).toEqual(frames['b.png']!.frame)
    expect(frames['a.png']!.frame).not.toEqual(frames['c.png']!.frame)
    expect(frames['far.png']!.frame).toEqual(frames['near.png']!.frame)
    expect(frames['far.png']!.spriteSourceSize).not.toEqual(frames['near.png']!.spriteSourceSize)
    expect(messages.join('\n')).toContain('5 images, 2 look like others')
  })

  it('has a name for each file, also when only the extension differs', async () => {
    const jpeg = await draw(32, 32, ground).jpeg().toBuffer()
    const files = {
      'hero.png': sprites['ball.png']!,
      'hero.webp': await sharp(sprites['red.png']).webp({ lossless: true }).toBuffer(),
      'hero.jpg': jpeg,
      'Hero2.JPEG': jpeg,
    }
    const output = await (await fixture({ 'main.js': uses(), ...inFolder('tiles', files) }, exact)).build()
    await expectSame(output, await atlasIn(output), files)
  })

  it('shows images as browsers do', async () => {
    const image = draw(40, 24, (x) => (x < 20 ? [200, 30, 30] : [30, 30, 200]))
    const files = {
      'turned.jpg': await image.clone().withMetadata({ orientation: 6 }).jpeg({ quality: 100 }).toBuffer(),
      'deep.png': await image.clone().toColourspace('rgb16').png().toBuffer(),
      'gray.png': await image.clone().toColourspace('b-w').png().toBuffer(),
    }
    const output = await (await fixture({ 'main.js': uses(), ...inFolder('tiles', files) }, exact)).build()
    const [one] = (await atlasIn(output)).pages
    expect(one!.frames['turned.jpg']!.sourceSize).toEqual({ w: 24, h: 40 })
    const texture = await pictureOf(await fileOf(output, one!))
    const colorOf = (name: string): number[] => {
      const { x, y } = one!.frames[name]!.frame
      return at(texture, x, y)
    }
    expect(colorOf('deep.png')).toEqual([200, 30, 30, 255])
    expect(new Set(colorOf('gray.png').slice(0, 3)).size).toBe(1)
  })

  it('is the same in every build, and in any order of the files', async () => {
    const names = Object.keys(sprites)
    const first = await fixture({ 'main.js': uses(), ...inFolder() }, off)
    const reversed = Object.fromEntries(names.toReversed().map((name) => [name, sprites[name]!]))
    const second = await fixture({ 'main.js': uses(), ...inFolder('tiles', reversed) }, off)
    const outputs = [await first.build(), await second.build(), await first.build()]
    for (const output of outputs) {
      expect(output.files).toEqual(outputs[0]!.files)
      for (const name of output.files) expect(await output.read(name)).toEqual(await outputs[0]!.read(name))
    }
  })

  it('works when squeezeGame() is used twice, and gives a server the same names', async () => {
    const files = { 'main.js': uses(), ...inFolder(), 'tiles/photo.png': photo }
    const one = await (await fixture(files, off)).build()
    const two = await fixture(files, [off, off])
    expect((await two.build()).files).toEqual(one.files)
    const dir = path.join(two.root, 'server')
    await viteBuild({
      root: two.root,
      configFile: false,
      logLevel: 'silent',
      plugins: [squeezeGame(off)],
      build: { ssr: 'main.js', outDir: dir, rolldownOptions: { output: { entryFileNames: 'main.js' } } },
    })
    const [name] = images(one)
    expect(await readFile(path.join(dir, 'main.js'), 'utf8')).toContain(name)
  })

  it('finds a folder with an alias, or from the root', async () => {
    for (const folder of ['@/tiles', '/src/tiles', '../src/tiles', '../src/ui-1.5@2x']) {
      const name = folder.endsWith('tiles') ? 'src/tiles' : 'src/ui-1.5@2x'
      const { build } = await fixture(
        { 'src/main.js': uses(folder), ...inFolder(name), 'index.html': page('/src/main.js') },
        off,
      )
      const output = await build({ resolve: { alias: { '@': '/src' } } })
      expect(Object.keys((await atlasIn(output)).pages[0]!.frames)).toHaveLength(9)
    }
  })

  it('costs nothing when nobody uses it', async () => {
    const plain = await (await fixture({ 'main.js': 'console.log(1)' }, off)).build()
    const files = { 'main.js': `import atlas from './tiles?atlas'\nconsole.log(1)`, ...inFolder() }
    const unused = await (await fixture(files, off)).build()
    expect(await unused.scripts()).toBe(await plain.scripts())
  })
})

describe('the format of an atlas', () => {
  const files = (): Files => ({ 'main.js': uses(), ...inFolder(), 'tiles/photo.png': photo })
  const formats = async (options: GameOptions): Promise<string[]> =>
    kinds(await (await fixture(files(), { ...off, ...options })).build())

  it('follows the options for textures', async () => {
    expect(await formats({})).toEqual(['tiles.webp'])
    expect(await formats({ textures: { format: 'avif' } })).toEqual(['tiles.avif'])
    expect(await formats({ textures: { exclude: '**/photo.png' } })).toEqual(['tiles.png'])
    expect(await formats({ textures: { include: '**/other/*' } })).toEqual(['tiles.png'])
    expect(await formats({ textures: false })).toEqual(['tiles.png'])
  })

  it('keeps numbers, and files that have to stay exact, on their own page', async () => {
    const output = await (
      await fixture(files(), { ...off, textures: { data: '**/{photo,ball}.png' } })
    ).build({ build: { assetsInlineLimit: 0 } })
    const atlas = await atlasIn(output)
    expect(atlas.pages).toHaveLength(2)
    const one = atlas.pages.find(({ frames }) => 'photo.png' in frames)!
    expect(Object.keys(one.frames)).toEqual(['ball.png', 'photo.png'])
    await expectSame(
      output,
      { ...atlas, pages: [one] },
      { 'ball.png': sprites['ball.png']!, 'photo.png': photo },
    )

    const bumps = { 'a.png': await png(64, 64, normals), 'b.png': await png(50, 70, normals) }
    const maps = await (await fixture({ 'main.js': uses(), ...inFolder('tiles', bumps) }, off)).build()
    await expectSame(maps, await atlasIn(maps), bumps)
  })

  it('does not take a page for a normal map when it also has pictures', async () => {
    const list = { 'bumps.png': await png(160, 160, normals), 'red.png': sprites['red.png']! }
    // The page of both is still like a normal map.
    const files = { 'main.js': uses('./normals'), ...inFolder('normals', list) }
    const output = await (await fixture(files, off)).build()
    const [one] = (await atlasIn(output)).pages
    const { x, y, w, h } = one!.frames['bumps.png']!.frame
    const extract = { left: x, top: y, width: w, height: h }
    const shown = await sharp(await fileOf(output, one!))
      .extract(extract)
      .removeAlpha()
      .raw()
      .toBuffer()
    expect(shown.equals(await sharp(list['bumps.png']).removeAlpha().raw().toBuffer())).toBe(false)
  })

  it('does not take the name of a sprite for a kind of texture', async () => {
    const list = { 'arm.png': photo, 'mask.png': photo }
    const output = await (await fixture({ 'main.js': uses(), ...inFolder('tiles', list) }, off)).build()
    const alone = await (
      await fixture({ 'main.js': uses(), ...inFolder('tiles', { 'a.png': photo }) }, off)
    ).build()
    expect((await output.read(/tiles/)).length).toBe((await alone.read(/tiles/)).length)
  })

  it('becomes a part of the script when it is tiny', async () => {
    const tiny = { 'a.png': await solid(8, 8, [1, 2, 3, 255]) }
    const output = await (await fixture({ 'main.js': uses(), ...inFolder('tiles', tiny) }, exact)).build()
    expect(images(output)).toEqual([])
    const atlas = await atlasIn(output)
    expect(atlas.pages[0]!.image).toMatch(/^data:image\/webp;base64,/)
    await expectSame(output, atlas, tiny)
  })

  it('still works when squeezeGame() is turned off', async () => {
    process.env['SQUEEZEKIT_GAME_DISABLE'] = '1'
    try {
      const { build, messages } = await fixture(files(), off)
      const output = await build()
      expect(kinds(output)).toEqual(['tiles.png'])
      await expectSame(output, await atlasIn(output), { ...sprites, 'photo.png': photo })
      expect(messages.join('\n')).not.toContain('Atlases')
    } finally {
      delete process.env['SQUEEZEKIT_GAME_DISABLE']
    }
  })
})

describe('images that do not fit', () => {
  it('get more pages, and none is lost', async () => {
    const options = { ...off, textures: { data: '**', maxSize: 90 } }
    const { build, messages } = await fixture({ 'main.js': uses(), ...inFolder() }, options)
    const output = await build({ build: { assetsInlineLimit: 0 } })
    const atlas = await atlasIn(output)
    expect(atlas.pages.length).toBeGreaterThan(1)
    for (const { meta } of atlas.pages) expect(Math.max(meta.size.w, meta.size.h)).toBeLessThanOrEqual(88)
    await expectSame(output, atlas, sprites)
    expect(kinds(output)).toEqual(atlas.pages.map((_, i) => `tiles-${i + 1}.webp`))
    expect(messages.join('\n')).toMatch(/ {4}tiles, page 1 {2}[\d.]+ kB, \d+x\d+/)
  })

  it('are left out with a reason', async () => {
    const picture = draw(32, 32, ground)
    const frame = (color: number[]): Promise<Buffer> => png(32, 32, () => color)
    const { build, messages } = await fixture(
      {
        'main.js': uses(),
        'tiles/ok.png': sprites['red.png']!,
        'tiles/logo.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>',
        'tiles/fire.gif': await picture.clone().gif().toBuffer(),
        'tiles/run.webp': await sharp(await Promise.all([frame([200, 0, 0]), frame([0, 0, 200])]), {
          join: { animated: true },
        })
          .webp()
          .toBuffer(),
        'tiles/long.png': await solid(4097, 20, [1, 2, 3, 255]),
      },
      off,
    )
    const { pages } = await atlasIn(await build())
    expect(Object.keys(pages[0]!.frames)).toEqual(['ok.png'])
    const text = messages.join('\n')
    expect(text).toContain('Atlases          1 image in 1 file')
    expect(text).toContain('tiles/fire.gif is not in the atlas: GIF files are mostly animated')
    expect(text).toContain('tiles/logo.svg is not in the atlas: an SVG file has no size in pixels')
    expect(text).toContain(
      'tiles/long.png is not in the atlas: it has 4097x20 pixels, and a page has at most 4096x4096',
    )
    expect(text).toContain('and 1 other file. "report": "verbose" lists all')
  })

  it('stay in the atlas when they are only large, with a hint', async () => {
    const files = { ...inFolder(), 'tiles/back.png': await solid(1100, 1000, [1, 2, 3, 255]) }
    const { build, messages } = await fixture({ 'main.js': uses(), ...files }, off)
    expect((await atlasIn(await build())).pages.flatMap(({ frames }) => Object.keys(frames))).toContain(
      'back.png',
    )
    expect(messages.join('\n')).toContain(
      'tiles/back.png has 1100x1000 pixels. Load it alone if it is not always on the screen',
    )
  })

  it('stop the build when they are broken, or give a warning', async () => {
    const files = { 'main.js': uses(), ...inFolder(), 'tiles/broken.png': 'no image' }
    await expect((await fixture(files, off)).build()).rejects.toThrow(
      'Cannot put tiles/broken.png into an atlas: this is not an image that sharp can read.',
    )
    const { build, messages } = await fixture(files, { ...off, onError: 'warn' })
    expect(Object.keys((await atlasIn(await build())).pages[0]!.frames)).toHaveLength(9)
    expect(messages.join('\n')).toContain('tiles/broken.png is not in the atlas: this is not an image')
  })

  it('can be all of them, and a missing folder stops the build', async () => {
    const { build, messages } = await fixture({ 'main.js': uses(), 'tiles/readme.txt': '' }, off)
    expect(await atlasIn(await build())).toEqual({ pages: [], textures: [] })
    expect(messages.join('\n')).toContain('The atlas tiles is empty')
    await expect((await fixture({ 'main.js': uses('./nothing') }, off)).build()).rejects.toThrow(
      './nothing?atlas',
    )
  })
})

describe('atlases for small screens', () => {
  const on = { ...off, textures: { data: '**', smallScreens: true } }
  const large = { build: { assetsInlineLimit: 0 } }

  it('are loaded when the screen has one pixel for each point', async () => {
    const { build, messages } = await fixture({ 'main.js': uses('./tiles@2x'), ...inFolder('tiles@2x') }, on)
    const output = await build(large)
    const [two, one] = [await atlasIn(output, 2), await atlasIn(output, 1)]
    expect(images(output)).toHaveLength(2)
    expect([two.pages[0]!.meta.scale, one.pages[0]!.meta.scale]).toEqual([2, 1])
    expect(two.pages[0]!.image).not.toBe(one.pages[0]!.image)
    await expectSame(output, two, sprites)

    const texture = await pictureOf(await fileOf(output, one.pages[0]!))
    expect(one.pages[0]!.meta.size).toEqual({ w: texture.width, h: texture.height })
    const { frames } = one.pages[0]!
    // Each pixel is the average of four, and no sprite has a part of its neighbors.
    expect(frames['ground.png']!.sourceSize).toEqual({ w: 17, h: 24 })
    expect(at(texture, frames['red.png']!.frame.x + 8, frames['red.png']!.frame.y + 11)).toEqual([
      255, 0, 0, 255,
    ])
    const before = await pictureOf(sprites['ball.png']!)
    const { frame, spriteSourceSize } = frames['ball.png']!
    const four = [0, 1].flatMap((y) => [0, 1].map((x) => at(before, 30 + x, 30 + y)))
    const average = [0, 1, 2, 3].map((c) => Math.round(four.reduce((sum, color) => sum + color[c]!, 0) / 4))
    expect(at(texture, frame.x + 15 - spriteSourceSize.x, frame.y + 15 - spriteSourceSize.y)).toEqual(average)
    const text = messages.join('\n')
    expect(text).toMatch(/Atlases {10}9 images in 1 file, .*, and [\d.]+ k?B for small screens/)
    expect(text).not.toContain('Small screens')
    // Players load one of both.
    expect(text).toMatch(/Graphics memory .*: 1 texture /)
  })

  it('look the same in PixiJS', async () => {
    const even = Object.fromEntries(Object.entries(sprites).filter(([name]) => /ball|far|empty/.test(name)))
    const { build } = await fixture({ 'main.js': uses('./tiles@2x'), ...inFolder('tiles@2x', even) }, on)
    const output = await build(large)
    const shown = async (ratio: number): Promise<unknown> => {
      const [one] = (await atlasIn(output, ratio)).pages
      const { w, h } = one!.meta.size
      const sheet = new Spritesheet(new Texture({ source: new TextureSource({ width: w, height: h }) }), one!)
      const textures = await sheet.parse()
      return Object.entries(textures).map(([name, { orig, trim, uvs }]) => [
        name,
        [orig.width, orig.height, trim?.x, trim?.y],
        [uvs.x0, uvs.y0],
      ])
    }
    expect(await shown(1)).toEqual(await shown(2))
  })

  it('are only there for "@2x", and when they are chosen', async () => {
    const names = async (folder: string, options: GameOptions, files = sprites): Promise<number> =>
      images(
        await (
          await fixture({ 'main.js': uses(`./${folder}`), ...inFolder(folder, files) }, options)
        ).build(large),
      ).length
    expect(await names('tiles', on)).toBe(1)
    expect(await names('tiles@3x', on)).toBe(1)
    expect(await names('tiles@2x', exact)).toBe(1)
    // Files with their own resolution have to be on another page, because it has one scale.
    const mixed = { 'a@2x.png': sprites['ball.png']!, 'b.png': sprites['red.png']! }
    expect(await names('tiles', exact, mixed)).toBe(2)
    expect(await names('tiles', on, mixed)).toBe(3)
  })

  it('count once for the start', async () => {
    const { build, messages } = await fixture(
      { 'main.js': uses('./tiles@2x'), ...inFolder('tiles@2x') },
      { ...on, initial: 'tiles@2x/walk/*.png' },
    )
    const output = await build(large)
    const start = /Start {12}([\d.]+) kB$/m.exec(messages.join('\n'))![1]
    const sizes = await Promise.all(
      output.files.map(async (name) => [name, (await output.read(name)).length] as const),
    )
    const small = (await atlasIn(output, 1)).pages[0]!.image.slice(1)
    const expected = sizes.reduce((sum, [name, bytes]) => (name === small ? sum : sum + bytes), 0)
    expect(start).toBe((expected / 1000).toFixed(1))
    expect(messages.join('\n')).not.toContain('no file matches')

    // Without the option, the largest start has one of both pages too.
    const open = await fixture({ 'main.js': uses('./tiles@2x'), ...inFolder('tiles@2x') }, on)
    await open.build(large)
    expect(open.messages.join('\n')).toMatch(
      new RegExp(`Start {12}between [\\d.]+ kB and ${start!.replace('.', '\\.')} kB`),
    )
  })
})

it('the progress bar knows the size of an atlas', async () => {
  const name = '@squeezekit/vite-plugin-squeeze/progress'
  const code = `${uses()}\nimport { sizeOf } from '${name}'\nglobalThis.size = sizeOf(atlas.pages[0].image)`
  const { build } = await fixture({ 'main.js': code, ...inFolder() }, off)
  const output = await build({
    resolve: { alias: { [name]: path.join(import.meta.dirname, '../src/progress.ts') } },
    build: { assetsInlineLimit: 0 },
  })
  const [image] = images(output)
  const [, json] = new RegExp(`id="${LIST_ID}">(.*?)</script>`).exec(await output.text('index.html'))!
  const list = JSON.parse(json!) as Record<string, number>
  expect(list[shortName(image!)]).toBe((await output.read(image!)).length)
})

describe('in dev', () => {
  const start = async (files: Files, options: GameOptions = off, config: InlineConfig = {}) => {
    const { root, messages } = await fixture({ 'main.js': uses(), ...files })
    const warnings: string[] = []
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: path.join(root, 'node_modules/.vite'),
      server: { middlewareMode: true, ws: false },
      optimizeDeps: { noDiscovery: true },
      plugins: [squeezeGame(options)],
      ...config,
    })
    server.config.logger.warn = (message) => void warnings.push(message)
    return { root, server, warnings, messages }
  }
  const load = async (server: ViteDevServer, folder = '/tiles'): Promise<Atlas> =>
    ((await server.ssrLoadModule(`${folder}?atlas`)) as { default: Atlas }).default
  /** Waits until the server has seen a change. */
  const until = async (check: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; i < 100; i++) {
      if (await check()) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('the server did not notice the change')
  }

  it('creates an atlas of the original pixels, and says what is not in it', async () => {
    const { root, server, warnings } = await start({ ...inFolder(), 'tiles/logo.svg': '<svg/>' })
    try {
      const { pages } = await load(server)
      expect(Object.keys(pages[0]!.frames).toSorted()).toEqual(Object.keys(sprites).toSorted())
      expect(pages[0]!.image).toMatch(/^\/node_modules\/\.cache\/squeezekit\/game\/[\da-f]{16}\/tiles\.png$/)
      const file = await readFile(path.join(root, pages[0]!.image))
      const output = { read: () => Promise.resolve(file) } as unknown as Output
      await expectSame(output, { pages, textures: [] }, sprites)
      expect(warnings.join('\n')).toContain('tiles/logo.svg is not in the atlas')
      // This is what a browser asks for.
      const script = await server.transformRequest('/main.js')
      expect(script!.code).toContain('/tiles?atlas')
      expect((await server.transformRequest('/tiles?atlas'))!.code).toContain('red.png')
    } finally {
      await server.close()
    }
  })

  it('follows files that change, are new or are removed', async () => {
    const { root, server } = await start(inFolder())
    const file = (name: string): string => path.join(root, 'tiles', name)
    const names = async (): Promise<string[]> =>
      (await load(server)).pages.flatMap(({ frames }) => Object.keys(frames))
    const widthOf = async (name: string): Promise<number | undefined> =>
      (await load(server)).pages.flatMap(({ frames }) => frames[name] ?? [])[0]?.sourceSize.w
    try {
      expect(await widthOf('red.png')).toBe(17)
      await writeFile(file('red.png'), await solid(19, 19, [255, 0, 0, 255]))
      await until(async () => (await widthOf('red.png')) === 19)
      await mkdir(file('new'))
      await writeFile(file('new/one.png'), sprites['ball.png']!)
      await until(async () => (await names()).includes('new/one.png'))
      await rename(file('new/one.png'), file('new/two.png'))
      await until(
        async () => (await names()).includes('new/two.png') && !(await names()).includes('new/one.png'),
      )
      await rm(file('walk'), { recursive: true })
      await until(async () => !(await names()).some((name) => name.startsWith('walk/')))
    } finally {
      await server.close()
    }
  })
})

it('follows new files in watch mode', async () => {
  const { root } = await fixture({ 'main.js': uses(), ...inFolder() })
  const outDir = path.join(root, 'dist')
  const watcher = (await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [squeezeGame(off)],
    build: { outDir, watch: {}, rolldownOptions: { output: { entryFileNames: 'main.js' } } },
  })) as unknown as {
    on(event: 'event', listener: (event: { code: string }) => void): void
    close(): Promise<void>
  }
  await new Promise<void>((resolve, reject) => {
    let changed = false
    const check = async (): Promise<void> => {
      const code = await readFile(path.join(outDir, 'main.js'), 'utf8')
      if (code.includes('later.png')) resolve()
      else if (!changed) {
        changed = true
        await writeFile(path.join(root, 'tiles/later.png'), sprites['ball.png']!)
      }
    }
    watcher.on('event', ({ code }) => {
      if (code === 'ERROR') reject(new Error('the build failed'))
      if (code === 'END') check().catch(reject)
    })
  })
  await watcher.close()
  expect(await readFile(path.join(outDir, 'main.js'), 'utf8')).toContain('red.png')
})
