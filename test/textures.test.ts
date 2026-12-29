import { readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { build as viteBuild } from 'vite'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { squeezeGame } from '../src/index.ts'
import { draw, ground, normals, png, sprite } from './drawing.ts'
import { fixture, page } from './helpers.ts'

const pixels = (file: Uint8Array): Promise<Buffer> => sharp(file).ensureAlpha().raw().toBuffer()
const formatOf = async (file: Uint8Array): Promise<string> => (await sharp(file).metadata()).format

let photo: Buffer
let ball: Buffer
let bumps: Buffer
beforeAll(async () => {
  photo = await png(160, 160, ground)
  ball = await png(128, 128, sprite(128))
  bumps = await png(160, 160, normals)
})

describe('textures from scripts', () => {
  it('replaces imports, globs and URLs', async () => {
    const { build, messages } = await fixture({
      'main.js': `
        import a from './a.png'
        import b from './b.png?url'
        const c = new URL('./c.png', import.meta.url).href
        const name = 'e'
        const e = new URL(\`./dynamic/\${name}.png\`, import.meta.url).href
        console.log(a, b, c, e, import.meta.glob('./all/*.png', { eager: true, import: 'default' }))`,
      'a.png': photo,
      'b.png': ball,
      'c.png': await png(150, 150, ground),
      'all/d.png': await png(140, 140, ground),
      'dynamic/e.png': await png(130, 130, ground),
    })
    const { files, scripts } = await build()
    expect(files.filter((name) => name.endsWith('.png'))).toEqual([])
    const names = files.filter((name) => name.endsWith('.webp')).map((name) => path.basename(name)[0])
    expect(names.toSorted()).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(await scripts()).not.toMatch(/assets\/[\w-]+\.png/)
    expect(messages.join('\n')).toMatch(/Textures {9}5 files from scripts/)
  })

  it('keeps numbers exactly, and colors of transparent pixels', async () => {
    const { build } = await fixture({
      'main.js': `import a from './bumps.png'; import b from './ball.png'; console.log(a, b)`,
      'bumps.png': bumps,
      'ball.png': ball,
    })
    const { read } = await build()
    expect(await pixels(await read(/bumps.*webp/))).toEqual(await pixels(bumps))
    const [before, after] = [await pixels(ball), await pixels(await read(/ball.*webp/))]
    let largest = 0
    for (let i = 0; i < before.length; i += 4) {
      if (before[i + 3] !== 0) continue
      expect(after[i + 3]).toBe(0)
      largest = Math.max(largest, Math.abs(before[i]! - after[i]!))
    }
    expect(largest).toBeLessThan(60)
  })

  it('uses "data" for files that the name says nothing about', async () => {
    const files = { 'main.js': `import a from './level.png'; console.log(a)`, 'level.png': photo }
    const exact = await fixture(files, { textures: { data: '**/level.png' } })
    const { files: names, read } = await exact.build()
    const found = names.find((name) => name.includes('level'))!
    expect(await pixels(await read(found))).toEqual(await pixels(photo))
  })

  it('leaves files alone that would look different', async () => {
    const image = draw(160, 160, ground)
    const { build, messages } = await fixture(
      {
        'main.js': `console.log(import.meta.glob('./*.{png,jpg,webp}', { eager: true, import: 'default' }))`,
        'deep.png': await image.clone().toColourspace('rgb16').png().toBuffer(),
        'wide.png': await image.clone().withIccProfile('p3').png().toBuffer(),
        'turned.jpg': await image.clone().withMetadata({ orientation: 6 }).jpeg().toBuffer(),
        'done.webp': await image.clone().webp().toBuffer(),
        'rough.jpg': await image.clone().jpeg({ quality: 90 }).toBuffer(),
      },
      { report: 'verbose' },
    )
    const { files } = await build()
    const kept = files.filter((name) => name.startsWith('assets/') && !name.endsWith('.js'))
    expect(kept.map((name) => name.replace(/-[\w-]{8}\./, '.')).toSorted()).toEqual([
      'assets/deep.png',
      'assets/done.webp',
      'assets/rough.jpg',
      'assets/turned.jpg',
      'assets/wide.png',
    ])
    const text = messages.join('\n')
    expect(text).toContain('skipped deep.png: it has 16 bits for each number')
    expect(text).toContain('skipped wide.png: it has a color profile other than sRGB')
    expect(text).toContain('skipped turned.jpg: it is turned by its metadata')
    expect(text).toContain('skipped done.webp: it is already compressed')
    expect(text).toContain('skipped rough.jpg: it holds numbers')
  })

  it('leaves images in pages and stylesheets to squeezeImages()', async () => {
    const files = {
      'index.html': page('/main.js', '<img src="/a.png" alt="">'),
      'main.js': `import './app.css'`,
      'app.css': `body { background: url('./b.png') }`,
      'a.png': photo,
      'b.png': ball,
    }
    const off = await (await fixture(files, { images: false })).build()
    expect(off.files.filter((name) => /\.(?:png|webp)$/.test(name))).toHaveLength(2)
    expect(off.files.some((name) => name.endsWith('.webp'))).toBe(false)
    const on = await fixture(files)
    expect(await (await on.build()).text('index.html')).toContain('<picture>')
    expect(on.messages.join('\n')).not.toContain('from scripts')
  })

  it('follows include, exclude and maxSize, and can be turned off', async () => {
    const files = {
      'main.js': `console.log(import.meta.glob('./*.png', { eager: true, import: 'default' }))`,
      'a.png': photo,
      'b.png': ball,
    }
    const names = async (options: object): Promise<string[]> => {
      const { files: all } = await (await fixture(files, { textures: options })).build()
      return all
        .filter((name) => /\.(?:png|webp|avif)$/.test(name))
        .map((name) => name.replace(/-[\w-]{8}\./, '.'))
    }
    expect(await names({ include: '**/a.png' })).toEqual(['assets/a.webp', 'assets/b.png'])
    expect(await names({ exclude: '**/a.png' })).toEqual(['assets/a.png', 'assets/b.webp'])
    expect(await names({ format: 'avif' })).toEqual(['assets/a.avif', 'assets/b.avif'])
    const small = await fixture(files, { textures: { maxSize: 80 } })
    const { width } = await sharp(await (await small.build()).read(/a-.*webp/)).metadata()
    expect(width).toBe(80)
    expect(small.messages.join('\n')).toContain('2 textures got fewer pixels because of "maxSize"')
    const off = await (await fixture(files, { textures: false })).build()
    expect(off.files.filter((name) => name.endsWith('.png'))).toHaveLength(2)
  })

  it('leaves small files in the script', async () => {
    const tiny = await png(8, 8, ground)
    const { build } = await fixture({
      'main.js': `import a from './tiny.png'; console.log(a)`,
      'tiny.png': tiny,
    })
    const { files, scripts } = await build()
    expect(files.filter((name) => /\.(?:png|webp)$/.test(name))).toEqual([])
    expect(await scripts()).toContain('data:image/png;base64')
  })

  it('uses the cache, and gives the same files again', async () => {
    const { build, messages } = await fixture({
      'main.js': `import a from './a.png'; console.log(a)`,
      'a.png': photo,
    })
    const first = await build()
    const second = await build()
    expect(second.files).toEqual(first.files)
    expect(messages.join('\n')).toMatch(/1 created, 0 from cache[\s\S]*0 created, 1 from cache/)
  })

  it('works when it is used twice', async () => {
    const files = { 'main.js': `import a from './a.png'; console.log(a)`, 'a.png': photo }
    const one = await (await fixture(files)).build()
    const two = await (await fixture(files, [{}, {}])).build()
    expect(two.files).toEqual(one.files)
  })

  it('stops for a broken file, or keeps it with a warning', async () => {
    const files = { 'main.js': `import a from './a.png?no-inline'; console.log(a)`, 'a.png': 'no image' }
    await expect((await fixture(files)).build()).rejects.toThrow(/Cannot change the texture a\.png/)
    const { build, messages } = await fixture(files, { onError: 'warn' })
    expect((await build()).files.some((name) => name.endsWith('.png'))).toBe(true)
    expect(messages.join('\n')).toContain('Cannot change the texture a.png')
  })

  it('stops for AVIF with an engine that cannot load it', async () => {
    const { build } = await fixture(
      { 'main.js': '', 'package.json': '{"dependencies":{"playcanvas":"2"}}' },
      { textures: { format: 'avif' } },
    )
    await expect(build()).rejects.toThrow('PlayCanvas cannot load AVIF textures')
  })

  it('gives a server the same names', async () => {
    const { root } = await fixture({ 'main.js': `import a from './a.png'; console.log(a)`, 'a.png': photo })
    const dir = path.join(root, 'server')
    await viteBuild({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [squeezeGame()],
      build: { ssr: 'main.js', outDir: dir, rolldownOptions: { output: { entryFileNames: 'main.js' } } },
    })
    const client = path.join(root, 'client')
    await viteBuild({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [squeezeGame()],
      build: { outDir: client, rolldownOptions: { output: { entryFileNames: 'main.js' } } },
    })
    // Both have to name the same file.
    const nameIn = async (file: string): Promise<string | undefined> =>
      /assets\/a-[\w-]+\.\w+/.exec(await readFile(file, 'utf8'))?.[0]
    const name = await nameIn(path.join(client, 'main.js'))
    expect(name).toMatch(/\.webp$/)
    expect(await nameIn(path.join(dir, 'main.js'))).toBe(name)
  })
})

describe('textures in public/', () => {
  it('keeps their names, and only changes what the game loads', async () => {
    const gltf = { asset: { version: '2.0' }, images: [{ uri: 'tex/skin%201.png' }] }
    const { build, root, messages } = await fixture(
      {
        'index.html': page(
          '/main.js',
          '<img src="/logo.png" alt=""><link rel="manifest" href="/app.webmanifest">',
        ),
        'main.js': `import './app.css'; console.log('/hero.png', '/sub/bumps.png')`,
        'app.css': `body { background: url('/back.png') }`,
        'public/hero.png': ball,
        'public/sub/bumps.png': bumps,
        'public/logo.png': photo,
        'public/back.png': photo,
        'public/favicon-32.png': photo,
        'public/start.png': photo,
        'public/app.webmanifest': JSON.stringify({ icons: [{ src: 'start.png' }] }),
        'public/model/robot.gltf': JSON.stringify(gltf),
        'public/model/tex/skin 1.png': photo,
      },
      { images: false, models: false },
    )
    const { read } = await build()
    expect(await formatOf(await read('hero.png'))).toBe('webp')
    expect(await formatOf(await read('sub/bumps.png'))).toBe('webp')
    expect(await pixels(await read('sub/bumps.png'))).toEqual(await pixels(bumps))
    for (const name of ['logo.png', 'back.png', 'favicon-32.png', 'start.png', 'model/tex/skin 1.png']) {
      expect([name, await formatOf(await read(name))]).toEqual([name, 'png'])
    }
    expect(await formatOf(await readFile(path.join(root, 'public/hero.png')))).toBe('png')
    expect(messages.join('\n')).toMatch(/hero\.png {2}65\.5 kB, 128x128|2 files from scripts/)
  })

  it('stays away from public/ when Vite does not copy it', async () => {
    const { build } = await fixture({ 'main.js': '', 'public/hero.png': ball })
    const { files } = await build({ build: { copyPublicDir: false } })
    expect(files).not.toContain('hero.png')
  })
})

it('only creates atlases and letters in dev', () => {
  const plugins = squeezeGame().flat() as { name: string; apply?: unknown }[]
  const all = plugins.filter(({ name }) => name.includes('squeeze:game'))
  // Workers have no plugins of their own in dev, but those for atlases and letters have to reach them.
  const own = all.filter(({ name }) => !/:game-(?:atlas|msdf|workers)$/.test(name))
  expect([all.length, own.length]).toEqual([7, 4])
  for (const { apply } of own) expect(apply).toBe('build')
})

it('follows changes in watch mode', async () => {
  const { root } = await fixture({ 'main.js': `import a from './a.png'; console.log(a)`, 'a.png': photo })
  const outDir = path.join(root, 'dist')
  const watcher = (await viteBuild({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [squeezeGame()],
    build: { outDir, watch: {} },
  })) as unknown as {
    on(event: 'event', listener: (event: { code: string }) => void): void
    close(): Promise<void>
  }
  /** The names of the texture after each build that changed something. */
  const names: string[] = []
  await new Promise<void>((resolve, reject) => {
    const check = async (): Promise<void> => {
      const files = await readdir(path.join(outDir, 'assets'))
      const name = files.find((file) => !file.endsWith('.js'))!
      // The file system can report the new files of this test late, and Vite then builds twice.
      if (names.includes(name)) return
      names.push(name)
      if (names.length === 1) await writeFile(path.join(root, 'a.png'), ball)
      else resolve()
    }
    watcher.on('event', ({ code }) => {
      if (code === 'ERROR') reject(new Error('the build failed'))
      if (code === 'END') check().catch(reject)
    })
  })
  await watcher.close()
  expect(names).toEqual([expect.stringMatching(/^a-.*webp$/), expect.stringMatching(/^a-.*webp$/)])
})
