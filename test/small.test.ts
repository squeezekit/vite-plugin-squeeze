import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { Resolver, Spritesheet, Texture, TextureSource, resolveTextureUrl, spritesheetAsset } from 'pixi.js'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { draw, ground, normals, png, sprite } from './drawing.ts'
import { fixture, page, type Files, type Output } from './helpers.ts'

const on = { textures: { smallScreens: true } }
const pixels = (file: Uint8Array): Promise<Buffer> => sharp(file).ensureAlpha().raw().toBuffer()
const sizeOf = async (file: Uint8Array): Promise<string> => {
  const { width, height } = await sharp(file).metadata()
  return `${width}x${height}`
}
const small = ({ files }: Output): string[] => files.filter((name) => name.includes('@1x')).toSorted()

let photo: Buffer
let ball: Buffer
beforeAll(async () => {
  photo = await png(160, 160, ground)
  ball = await png(128, 128, sprite(128))
})

/** A page of a sprite sheet, as TexturePacker writes it. */
const sheet = (image: string, frames: object, meta: object = {}): string =>
  JSON.stringify({
    frames,
    animations: { walk: Object.keys(frames) },
    meta: {
      app: 'https://www.codeandweb.com/texturepacker',
      version: '1.1',
      image,
      format: 'RGBA8888',
      size: { w: 128, h: 128 },
      scale: '2',
      ...meta,
    },
  })
const frames = {
  'whole.png': {
    frame: { x: 0, y: 0, w: 64, h: 48 },
    rotated: false,
    trimmed: false,
    spriteSourceSize: { x: 0, y: 0, w: 64, h: 48 },
    sourceSize: { w: 64, h: 48 },
    anchor: { x: 0.5, y: 0.25 },
    borders: { left: 7, top: 5, right: 7, bottom: 5 },
  },
  'turned and trimmed.png': {
    frame: { x: 66, y: 2, w: 40, h: 20 },
    rotated: true,
    trimmed: true,
    spriteSourceSize: { x: 6, y: 10, w: 40, h: 20 },
    sourceSize: { w: 50, h: 34 },
  },
}

/** Loads a sprite sheet with the code of PixiJS, but reads the files from the disk. */
async function loadSheet(dir: string, src: string): Promise<Spritesheet> {
  const loader = {
    async load(asset: { src: string; data?: object } | [{ src: string }]) {
      if (!Array.isArray(asset)) return parse(asset.src, asset.data)
      const [{ src: image }] = asset
      const { width, height } = await sharp(await readFile(path.join(dir, image))).metadata()
      const { resolution } = resolveTextureUrl.parse!(image) as { resolution: number }
      const source = new TextureSource({ width: width / resolution, height: height / resolution, resolution })
      return { [image]: new Texture({ source }) }
    },
  }
  const parse = async (url: string, data = {}): Promise<Spritesheet> => {
    const json = JSON.parse(await readFile(path.join(dir, url), 'utf8')) as object
    expect(await spritesheetAsset.loader!.testParse!(json as never, { src: url } as never)).toBe(true)
    return (await spritesheetAsset.loader!.parse!(
      json as never,
      { src: url, data } as never,
      loader as never,
    )) as Spritesheet
  }
  return parse(src)
}

/** What PixiJS shows, in units of the screen. */
const shown = ({ textures, linkedSheets }: Spritesheet): unknown[] =>
  [textures, ...linkedSheets.map((other) => other.textures)].map((list) =>
    Object.entries(list).map(([name, { orig, trim, uvs, rotate, defaultAnchor, defaultBorders }]) => ({
      name,
      orig: [orig.width, orig.height],
      trim: trim && [trim.x, trim.y, trim.width, trim.height],
      uvs: { ...uvs },
      rotate,
      defaultAnchor,
      defaultBorders,
    })),
  )

describe('images for small screens', () => {
  it('are only there when they are chosen', async () => {
    const files = { 'main.js': '', 'public/hero@2x.png': ball }
    const without = await fixture(files)
    expect(small(await without.build())).toEqual([])
    expect(without.messages.join('\n')).not.toContain('Small screens')
    const { build, messages } = await fixture(files, on)
    const output = await build()
    expect(small(output)).toEqual(['hero@1x.png'])
    const large = await output.read('hero@2x.png')
    const half = await output.read('hero@1x.png')
    expect(await sizeOf(large)).toBe('128x128')
    expect(await sizeOf(half)).toBe('64x64')
    expect((await sharp(half).metadata()).format).toBe('webp')
    expect(messages.join('\n')).toMatch(/Small screens {4}1 file added, [\d.]+ k?B/)
    // The other files are the same as without the option.
    expect(large).toEqual(await (await without.build()).read('hero@2x.png'))
  })

  it('have the pixels that a graphics card would show', async () => {
    // Red and blue squares with black, transparent pixels around them, two pixels apart.
    const colors = draw(24, 12, (x, y) => {
      const inside = y >= 2 && y < 10
      if (inside && x >= 2 && x < 10) return [255, 0, 0, 255]
      if (inside && x >= 12 && x < 21) return [0, 0, 255, 255]
      return [0, 0, 0, 0]
    })
    const { build } = await fixture(
      { 'main.js': '', 'public/pair@2x.png': await colors.png().toBuffer() },
      { textures: { smallScreens: true, encode: { webp: { lossless: true } } } },
    )
    const data = await pixels(await (await build()).read('pair@1x.png'))
    const row = Array.from({ length: 12 }, (_, x) => [
      ...data.subarray((3 * 12 + x) * 4, (3 * 12 + x) * 4 + 4),
    ])
    const [none, red, blue] = [
      [0, 0, 0, 0],
      [255, 0, 0, 255],
      [0, 0, 255, 255],
    ]
    // Half of the last block is blue, so it is half transparent and as blue as before.
    const edge = [0, 0, 255, 128]
    expect(row).toEqual([none, red, red, red, red, none, blue, blue, blue, blue, edge, none])
  })

  it('round odd sides up, without stretching the picture', async () => {
    const image = draw(101, 51, (x, y) => (x === 100 || y === 50 ? [200, 10, 10] : [10, 10, 200]))
    const { build, messages } = await fixture(
      {
        'main.js': '',
        'public/odd@2x.png': await image.png().toBuffer(),
        'public/line@2x.png': await png(40, 1, ground),
      },
      { textures: { smallScreens: true, encode: { webp: { lossless: true } } } },
    )
    const output = await build()
    const half = await output.read('odd@1x.png')
    expect(await sizeOf(half)).toBe('51x26')
    const data = await pixels(half)
    expect([...data.subarray(49 * 4, 51 * 4)]).toEqual([10, 10, 200, 255, 200, 10, 10, 255])
    expect(small(output)).toEqual(['odd@1x.png'])
    expect(messages.join('\n')).toContain(
      'line@2x.png has no small version: one of its sides has only one pixel',
    )
  })

  it('follow the rules of other textures', async () => {
    const image = draw(160, 160, normals)
    const files = {
      'main.js': `import a from './own@2x.png'; console.log(a)`,
      'own@2x.png': photo,
      'public/photo@2x.jpg': await draw(160, 160, ground).jpeg({ quality: 95 }).toBuffer(),
      'public/done@2x.webp': await draw(160, 160, ground).webp().toBuffer(),
      'public/sub/bumps@2x.png': await image.png().toBuffer(),
      'public/deep@2x.png': await image.clone().toColourspace('rgb16').png().toBuffer(),
      'public/left@2x.png': photo,
      'public/other@3x.png': photo,
    }
    const { build, messages } = await fixture(files, {
      textures: { smallScreens: true, exclude: '**/left@2x.png' },
    })
    const output = await build()
    expect(small(output)).toEqual(['done@1x.webp', 'photo@1x.jpg', 'sub/bumps@1x.png'])
    for (const name of small(output)) expect(await sizeOf(await output.read(name))).toBe('80x80')

    // Numbers stay exact: each one is the average of four.
    const before = await sharp(files['public/sub/bumps@2x.png']).raw().toBuffer()
    const after = await sharp(await output.read('sub/bumps@1x.png'))
      .raw()
      .toBuffer()
    const average = (x: number, y: number, channel: number): number => {
      const at = (column: number, row: number): number => before[(row * 160 + column) * 3 + channel]!
      return Math.round(
        (at(x * 2, y * 2) + at(x * 2 + 1, y * 2) + at(x * 2, y * 2 + 1) + at(x * 2 + 1, y * 2 + 1)) / 4,
      )
    }
    for (const [x, y] of [
      [0, 0],
      [17, 42],
      [79, 79],
    ] as const) {
      const at = (y * 80 + x) * 3
      expect([...after.subarray(at, at + 3)]).toEqual([0, 1, 2].map((channel) => average(x, y, channel)))
    }
    const text = messages.join('\n')
    expect(text).toContain('deep@2x.png has no small version: it has 16 bits for each number')
    expect(text).not.toContain('left@2x.png has no small version')
  })

  it('never replace files of the project', async () => {
    const files = {
      'main.js': '',
      'public/a@2x.png': photo,
      'public/a@1x.png': ball,
      'public/b@2x.png': photo,
      'public/b.png': ball,
      'public/c@2x.png': photo,
      'public/ui@2x.json': sheet('ui@2x.png', frames),
      'public/ui@2x.png': ball,
      'public/ui.json': sheet('ui.png', {}, { scale: '1' }),
      'public/ui.png': photo,
    }
    const emits = {
      name: 'emits',
      generateBundle(this: { emitFile(file: object): void }) {
        this.emitFile({ type: 'asset', fileName: 'c@1x.png', source: 'mine' })
      },
    }
    const { build, messages } = await fixture(files, on, [emits])
    const output = await build()
    expect(small(output)).toEqual(['a@1x.png', 'c@1x.png'])
    expect(await output.text('c@1x.png')).toBe('mine')
    expect(await sizeOf(await output.read('a@1x.png'))).toBe('128x128')
    expect(messages.join('\n')).toContain('Small screens    0 files added')
    expect(messages.join('\n')).not.toContain('has no small version')
  })

  it('are left out for fonts, atlases, pages and other resolutions', async () => {
    const { build, messages } = await fixture(
      {
        'main.js': '',
        'index.html': page('/main.js', '<img src="/logo@2x.png" alt="">'),
        'public/logo@2x.png': photo,
        'public/fonts/title@2x.png': photo,
        'public/fonts/title@2x.fnt': 'info face="Title" size=32\npage id=0 file="title@2x.png"\n',
        'public/fonts/menu@2x.png': photo,
        'public/fonts/menu.xml': '<font><pages><page id="0" file="menu@2x.png"/></pages></font>',
        'public/spine/boy@2x.png': photo,
        'public/spine/boy.atlas': '\nboy@2x.png\nsize: 160,160\nfilter: Linear,Linear\nhead\n  xy: 2, 2\n',
        // It has the same name, and nothing to do with the atlas.
        'public/boy@2x.png': photo,
        'public/old@4x/hero@2x.png': photo,
      },
      { ...on, images: false, report: 'verbose' },
    )
    expect(small(await build())).toEqual(['boy@1x.png'])
    const text = messages.join('\n')
    expect(text).toContain('fonts/title@2x.png has no small version: it belongs to fonts/title@2x.fnt')
    expect(text).toContain('fonts/menu@2x.png has no small version: it belongs to fonts/menu.xml')
    expect(text).toContain('spine/boy@2x.png has no small version: it belongs to spine/boy.atlas')
    expect(text).toContain('logo@2x.png has no small version: a page, a stylesheet')
    expect(text).toContain('old@4x/hero@2x.png has no small version: its path has another resolution')
  })

  it('come from the cache in the next build', async () => {
    const { build } = await fixture({ 'main.js': '', 'public/hero@2x.png': ball }, on)
    const first = await build()
    const half = await first.read('hero@1x.png')
    const second = await build()
    expect(second.files).toEqual(first.files)
    expect(await second.read('hero@1x.png')).toEqual(half)
  })

  it('count as files, but not twice for the start and the memory', async () => {
    const files = { 'main.js': `console.log('hero')`, 'public/ui/hero@2x.png': ball }
    const numbers = async (options: object): Promise<[number, string, string]> => {
      const { build, messages } = await fixture(files, options)
      await build()
      const text = messages.join('\n')
      const memory = /Graphics memory {2}(.+)/.exec(text)![1]!
      return [Number(/ (\d+) files, /.exec(text)![1]), /Start {12}(.+)/.exec(text)![1]!, memory]
    }
    for (const initial of [undefined, ['ui/*'], ['ui/hero@1x.png']]) {
      const more = initial && { initial }
      const [count, start, memory] = await numbers({ ...more })
      // Without the option, the last pattern matches nothing.
      const wanted = initial?.[0] === 'ui/hero@1x.png' ? (await numbers({ initial: ['ui/*'] }))[1] : start
      expect(await numbers({ ...on, ...more })).toEqual([count + 1, wanted, memory])
    }
  })
})

describe('sprite sheets for small screens', () => {
  const pages = (): Files => ({
    'main.js': '',
    'public/ui/all-0@2x.json': sheet('all-0@2x.png', frames, {
      related_multi_packs: ['all-1@2x.json'],
      smartupdate: '$TexturePacker:SmartUpdate$',
    }),
    'public/ui/all-0@2x.png': ball,
    'public/ui/all-1@2x.json': sheet(
      'all-1@2x.png',
      { 'last.png': { frame: { x: 2, y: 4, w: 60, h: 80 } } },
      { size: { w: 160, h: 160 }, related_multi_packs: ['all-0@2x.json'] },
    ),
    'public/ui/all-1@2x.png': photo,
  })

  it('look the same in PixiJS', async () => {
    const { build, messages } = await fixture(pages(), on)
    const output = await build()
    expect(small(output)).toEqual([
      'ui/all-0@1x.json',
      'ui/all-0@1x.png',
      'ui/all-1@1x.json',
      'ui/all-1@1x.png',
    ])
    expect(await sizeOf(await output.read('ui/all-0@1x.png'))).toBe('64x64')
    const large = await loadSheet(output.dir, 'ui/all-0@2x.json')
    const half = await loadSheet(output.dir, 'ui/all-0@1x.json')
    expect(half.textureSource.pixelWidth).toBe(64)
    expect(half.linkedSheets).toHaveLength(1)
    expect(shown(half)).toEqual(shown(large))
    expect(messages.join('\n')).toMatch(/Small screens {4}4 files added/)
  })

  it('only change what belongs to the size', async () => {
    const { build } = await fixture(pages(), on)
    const text = await (await build()).text('ui/all-0@1x.json')
    const [whole, turned] = Object.values(frames)
    const expected = JSON.parse(
      sheet(
        'all-0@1x.png',
        {
          'whole.png': {
            ...whole,
            frame: { x: 0, y: 0, w: 32, h: 24 },
            spriteSourceSize: { x: 0, y: 0, w: 32, h: 24 },
            sourceSize: { w: 32, h: 24 },
          },
          'turned and trimmed.png': {
            ...turned,
            frame: { x: 33, y: 1, w: 20, h: 10 },
            spriteSourceSize: { x: 3, y: 5, w: 20, h: 10 },
            sourceSize: { w: 25, h: 17 },
          },
        },
        {
          size: { w: 64, h: 64 },
          scale: '1',
          related_multi_packs: ['all-1@1x.json'],
          smartupdate: '$TexturePacker:SmartUpdate$',
        },
      ),
    ) as object
    expect(JSON.parse(text)).toEqual(expected)
  })

  it('keep the size on the screen for every kind of "scale"', async () => {
    for (const [scale, expected] of [
      ['1', '0.5'],
      [2, 1],
      [undefined, undefined],
    ] as const) {
      const { build } = await fixture(
        {
          'main.js': '',
          'public/ui@2x.png.json': sheet('ui@2x.png', frames, { scale }),
          'public/ui@2x.png': ball,
        },
        on,
      )
      const { dir, text } = await build()
      const { meta } = JSON.parse(await text('ui@1x.png.json')) as { meta: { scale: unknown } }
      expect(meta.scale).toBe(expected)
      const [large, half] = [await loadSheet(dir, 'ui@2x.png.json'), await loadSheet(dir, 'ui@1x.png.json')]
      expect(shown(half)).toEqual(shown(large))
    }
  })

  it('are left out when a sprite would show its neighbors', async () => {
    const odd = { 'odd.png': { frame: { x: 1, y: 0, w: 64, h: 64 } } }
    const files = pages()
    files['public/ui/all-1@2x.json'] = sheet('all-1@2x.png', odd, {
      related_multi_packs: ['all-0@2x.json'],
    })
    const { build, messages } = await fixture(files, on)
    expect(small(await build())).toEqual([])
    const text = messages.join('\n')
    expect(text).toContain(
      'ui/all-1@2x.json has no small version: "x" in "frame" of "odd.png" is 1, and only even numbers can be halved',
    )
    expect(text).toContain(
      'ui/all-0@2x.json has no small version: it only works together with ui/all-1@2x.json',
    )
  })

  it('are left out when their files do not fit together', async () => {
    const { build, messages } = await fixture(
      {
        'main.js': '',
        // The large image belongs to a file without a resolution, so nothing could use a small one.
        'public/a.json': sheet('a@2x.png', frames),
        'public/a@2x.png': ball,
        'public/b@2x.json': sheet('b.png', frames),
        'public/b.png': ball,
        'public/c@2x.json': sheet('c@2x.png', frames, { related_multi_packs: ['c-1.json'] }),
        'public/c@2x.png': ball,
        'public/c-1.json': sheet('c-1.png', frames),
        'public/c-1.png': ball,
        'public/d@2x.json': sheet('d@2x.svg', frames),
        'public/d@2x.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
        'public/e@2x.json': sheet('e@2x.png', frames),
        'public/e@2x.png': ball,
        'public/e.png': ball,
        'public/data@2x.json': '{"level": 1}',
        'public/broken@2x.json': '{"frames"',
      },
      { ...on, report: 'verbose' },
    )
    expect(small(await build())).toEqual([])
    const text = messages.join('\n')
    expect(text).not.toContain('a@2x.png has no small version')
    expect(text).toContain('b@2x.json has no small version: its image b.png has no "@2x"')
    expect(text).toContain('c-1.json has no small version: other pages of the sprite sheet have "@2x"')
    expect(text).toContain('d@2x.json has no small version: there is no image d@2x.svg')
    expect(text).toContain('e@2x.json has no small version: its image e@2x.png has a small version without')
  })

  it('need an image that "maxSize" does not change', async () => {
    const { build, messages } = await fixture(
      { 'main.js': '', 'public/ui@2x.json': sheet('ui@2x.png', frames), 'public/ui@2x.png': ball },
      { textures: { smallScreens: true, maxSize: 100 } },
    )
    expect(small(await build())).toEqual([])
    expect(messages.join('\n')).toContain('"maxSize" changes the size of its image')
  })
})

it('PixiJS chooses the files as the documentation says', () => {
  const choose = (src: string, resolution: number): string => {
    const resolver = new Resolver()
    resolver.parsers.push(resolveTextureUrl)
    resolver.prefer({ params: { format: ['webp', 'png'], resolution: [resolution] } })
    resolver.add({ alias: 'hero', src })
    return resolver.resolveUrl('hero') as string
  }
  expect(choose('hero@{1,2}x.png', 1)).toBe('hero@1x.png')
  expect(choose('hero@{1,2}x.png', 2)).toBe('hero@2x.png')
  // A phone with three pixels for each point would get the small file.
  expect(choose('hero@{1,2}x.png', 3)).toBe('hero@1x.png')
  // A name without a resolution is `@1x`.
  expect(choose('hero{@2x,}.png', 1)).toBe('hero.png')
})
