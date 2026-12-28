import { randomBytes } from 'node:crypto'
import { readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createServer, type InlineConfig, type Plugin } from 'vite'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { LIST_ID, shortName, type SizeList } from '../src/list.ts'
import { squeezeGame } from '../src/index.ts'
import { createList } from '../src/sizes.ts'
import { ground, png, sprite } from './drawing.ts'
import { fixture, page, type Files, type Output } from './helpers.ts'

const PROGRESS = '@squeezekit/vite-plugin-squeeze/progress'
/** What `package.json` does for the project of a user. */
const resolve = { alias: { [PROGRESS]: path.join(import.meta.dirname, '../src/progress.ts') } }
const options = { audio: false, video: false } as const

const ELEMENT = new RegExp(`<script type="application/json" id="${LIST_ID}">(.*?)</script>`, 'g')
const listsIn = (html: string): SizeList[] =>
  [...html.matchAll(ELEMENT)].map(([, json]) => JSON.parse(json!) as SizeList)
const listOf = async (output: Output, name = 'index.html'): Promise<SizeList> => {
  const lists = listsIn(await output.text(name))
  expect(lists).toHaveLength(1)
  return lists[0]!
}
/** The files of the output that are in the list. Each one has to have the right size. */
async function listed(output: Output, name?: string): Promise<string[]> {
  const list = await listOf(output, name)
  const found: string[] = []
  for (const file of output.files) {
    const size = list[shortName(file, list[''])]
    if (size === undefined) continue
    expect([file, size]).toEqual([file, (await stat(path.join(output.dir, file))).size])
    found.push(file)
  }
  expect(found).toHaveLength(Object.keys(list).filter(Boolean).length)
  return found.map((file) => file.replace(/-[\w-]{8}\./, '.')).toSorted()
}

let photo: Buffer
let ball: Buffer
beforeAll(async () => {
  photo = await png(160, 160, ground)
  ball = await png(128, 128, sprite(128))
})
afterEach(() => vi.unstubAllGlobals())

/** Files that Vite does not put into the scripts. */
const data = randomBytes(6000)
const uses = (code: string): string =>
  `import { sizeOf } from '${PROGRESS}'\nglobalThis.sizes = sizeOf;\n${code}`

describe('the sizes of the files', () => {
  it('are only there when the game asks for them', async () => {
    const files = { 'public/hero.png': photo }
    const code = `console.log('game')`
    const without = await fixture({ ...files, 'main.js': code }, options)
    const plain = await without.build({ resolve })
    expect(await plain.text('index.html')).not.toContain(LIST_ID)
    expect(without.messages.join('\n')).not.toContain('Progress bar')

    // Code that nobody uses is not a part of the game.
    const unused = await fixture(
      { ...files, 'main.js': `import { sizeOf } from '${PROGRESS}'\n${code}` },
      options,
    )
    const same = await unused.build({ resolve })
    expect(same.files).toEqual(plain.files)
    for (const name of plain.files) expect(await same.read(name)).toEqual(await plain.read(name))
  })

  it('are right for all files that the game can load', async () => {
    const files: Files = {
      'main.js': uses(`import './style.css'
import hero from './hero.png'
import unused from './unused.bin?url'
import { level } from './level.js'
console.log(hero, new URL('./sound.bin', import.meta.url).href, import.meta.glob('./all/*', { query: '?url' }))
import('./later.js')`),
      'level.js': `export const level = 1`,
      'later.js': `import url from './later.bin?url'; console.log(url)`,
      'style.css': `body { background: url('./back.bin') }`,
      'hero.png': photo,
      'sound.bin': data,
      'back.bin': randomBytes(6000),
      'unused.bin': randomBytes(6000),
      'later.bin': randomBytes(6000),
      'all/1.bin': randomBytes(6000),
      'all/2.bin': randomBytes(6000),
      'public/enemy.png': photo,
      'public/ui@2x.png': ball,
      'public/levels/my level.json': '{"a":1}',
      'public/favicon.ico': data,
      'public/robots.txt': 'User-agent: *',
      'public/help.html': '<p>Help</p>',
    }
    const compress: Plugin = {
      name: 'compress',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'enemy.png.gz', source: 'x' })
        this.emitFile({ type: 'asset', fileName: 'data.gz', source: 'xyz' })
      },
    }
    const game = await fixture(files, { ...options, textures: { smallScreens: true } }, [compress])
    const output = await game.build({ resolve, build: { sourcemap: true, manifest: true } })
    expect(await listed(output)).toEqual([
      'assets/1.bin',
      'assets/2.bin',
      'assets/hero.webp',
      'assets/later.bin',
      'assets/sound.bin',
      'data.gz',
      'enemy.png',
      'levels/my level.json',
      'ui@1x.png',
      'ui@2x.png',
    ])
    // It has WebP inside, so the size of the original would be wrong.
    expect((await output.read('enemy.png')).length).toBeLessThan(photo.length)
    expect(game.messages.join('\n')).toMatch(/Progress bar {5}knows 10 files, with \d+ B in index\.html/)
  })

  it('change without a new name for a script', async () => {
    const game = await fixture({ 'main.js': uses(''), 'public/level.bin': data }, options)
    const before = await game.build({ resolve })
    await writeFile(path.join(game.root, 'public/level.bin'), data.subarray(1))
    const after = await game.build({ resolve, build: { outDir: 'second' } })
    expect(after.files).toEqual(before.files)
    expect(await after.scripts()).toBe(await before.scripts())
    expect(await listOf(before)).toEqual({ [shortName('level.bin')]: 6000 })
    expect(await listOf(after)).toEqual({ [shortName('level.bin')]: 5999 })
  })

  it.each<[string, InlineConfig]>([
    ['a relative base', { base: './' }],
    ['an absolute base', { base: '/games/one/' }],
    ['a base on another server', { base: 'https://cdn.example/games/' }],
    ['renderBuiltUrl', { experimental: { renderBuiltUrl: (name) => `https://cdn.example/x/${name}` } }],
    [
      'names without a hash',
      { build: { rolldownOptions: { output: { assetFileNames: 'files/[name][extname]' } } } },
    ],
  ])('work with %s', async (_, config) => {
    const main = uses(`import hero from './my höro.bin?url'; globalThis.hero = hero`)
    const game = await fixture({ 'main.js': main, 'my höro.bin': data }, options)
    const output = await game.build({ resolve, ...config })
    const html = await output.text('index.html')
    const [, json] = [...html.matchAll(ELEMENT)][0]!
    // Runs the scripts of the build, as a browser would.
    const baseURI = 'https://games.example/games/one/'
    vi.stubGlobal('document', {
      baseURI,
      getElementById: (id: string) => (id === LIST_ID ? { textContent: json } : null),
      querySelectorAll: () => [],
      createElement: () => ({ relList: { supports: () => true } }),
    })
    const script = output.files.find((name) => name.endsWith('.js'))!
    await import(/* @vite-ignore */ path.join(output.dir, script))
    const { hero, sizes } = globalThis as unknown as { hero: string; sizes(url: string): number | undefined }
    expect(hero).toMatch(/\.bin$/)
    expect(sizes(hero)).toBe(6000)
    expect(await listed(output)).toHaveLength(1)
  })

  it('are in each page that needs them', async () => {
    const game = await fixture(
      {
        'main.js': `import('./later.js')`,
        'later.js': uses(''),
        'about.js': `console.log('about')`,
        'about.html': page('/about.js'),
        'pages/level.html': page('/main.js'),
        'public/level.bin': data,
      },
      options,
    )
    const input = ['index.html', 'about.html', 'pages/level.html'].map((name) => path.join(game.root, name))
    const output = await game.build({ resolve, build: { rolldownOptions: { input } } })
    expect(await listed(output)).toEqual(['level.bin'])
    expect(await listed(output, 'pages/level.html')).toEqual(['level.bin'])
    expect(await output.text('about.html')).not.toContain(LIST_ID)
    expect(game.messages.join('\n')).toMatch(/knows 1 file, with \d+ B in each of 2 pages/)
  })

  it('come before the first script, and after the encoding', async () => {
    const html = `<!doctype html><html><head><!-- <script src="old.js"></script> --><script>var a</script>
<meta charset="utf-8"><title>é</title><!-- <script src="older.js"></script> --><script>var b</script><script type="module" async src="/main.js"></script></head></html>`
    const game = await fixture({ 'index.html': html, 'main.js': uses(''), 'public/level.bin': data }, options)
    const built = await (await game.build({ resolve })).text('index.html')
    const at = (text: string): number => {
      expect(built).toContain(text)
      return built.indexOf(text)
    }
    expect(at('charset')).toBeLessThan(at(LIST_ID))
    expect(at('older.js')).toBeLessThan(at(LIST_ID))
    expect(at(LIST_ID)).toBeLessThan(at('var b'))
    expect(at(LIST_ID)).toBeLessThan(at('async'))
  })

  it('come right after the encoding when all scripts are in front of it', async () => {
    const move: Plugin = {
      name: 'move',
      transformIndexHtml: {
        order: 'post',
        handler: (html) => html.replace(/<meta.*?>/, '').replace('</head>', '<meta charset="utf-8"></head>'),
      },
    }
    const html =
      '<!doctype html><html><head><meta charset="utf-8"><script type="module" src="/main.js"></script></head></html>'
    const game = await fixture(
      { 'index.html': html, 'main.js': uses(''), 'public/level.bin': data },
      options,
      [move],
    )
    const output = await game.build({ resolve })
    expect(await listed(output)).toEqual(['level.bin'])
    expect(await output.text('index.html')).toMatch(
      /<\/script>\s*<meta charset="utf-8"><script type="application\/json"/,
    )
  })

  it('work when a plugin moves the scripts into the page', async () => {
    const inline: Plugin = {
      name: 'inline',
      enforce: 'post',
      generateBundle(_, bundle) {
        const html = bundle['index.html']!
        for (const [name, file] of Object.entries(bundle)) {
          if (file.type !== 'chunk' || html.type !== 'asset') continue
          const script = `<script type="module">${file.code}</script>`
          html.source = String(html.source).replace(/<script[^>]*><\/script>/, () => script)
          delete bundle[name]
        }
      },
    }
    const game = await fixture({ 'main.js': uses(''), 'public/level.bin': data }, options, [inline])
    const output = await game.build({ resolve })
    expect(output.files.toSorted()).toEqual(['index.html', 'level.bin'])
    expect(await listed(output)).toEqual(['level.bin'])
  })

  it('are only once in a page when the function is in the config twice', async () => {
    const files = { 'main.js': uses(''), 'public/hero.png': photo }
    const game = await fixture(files, [options, { ...options, textures: false }])
    expect(await listed(await game.build({ resolve }))).toEqual(['hero.png'])
  })

  it('contain what other plugins change in the output', async () => {
    const files = { 'main.js': uses(''), 'public/a.bin': data, 'public/b.bin': data }
    const change: Plugin = {
      name: 'change',
      generateBundle: {
        order: 'post',
        handler() {
          this.emitFile({ type: 'asset', fileName: 'a.bin', source: 'small' })
        },
      },
    }
    const game = await fixture(files, options, [change])
    expect(await listed(await game.build({ resolve }))).toEqual(['a.bin', 'b.bin'])
    expect(game.messages.join('\n')).not.toContain('Another plugin')

    const late: Plugin = {
      name: 'late',
      async writeBundle({ dir }) {
        await writeFile(path.join(dir!, 'b.bin'), 'small')
      },
    }
    const other = await fixture(files, options, [late])
    await other.build({ resolve })
    expect(other.messages.join('\n')).toContain(
      'Another plugin changed b.bin after the progress bar got the sizes',
    )
  })

  it('cannot reach a game whose HTML file comes from somewhere else', async () => {
    const game = await fixture({ 'main.js': uses(''), 'public/level.bin': data }, options)
    const output = await game.build({
      resolve,
      build: { rolldownOptions: { input: path.join(game.root, 'main.js') } },
    })
    expect(output.files.some((name) => name.endsWith('.html'))).toBe(false)
    expect(game.messages.join('\n')).toContain('Vite writes no HTML file for it here')
  })

  it.each(['first', 'second'])('work when only the %s output has pages', async (one) => {
    /** Such as `@vitejs/plugin-legacy`, which removes everything except for scripts. */
    const legacy: Plugin = {
      name: 'legacy',
      enforce: 'post',
      generateBundle({ entryFileNames }, bundle) {
        if (String(entryFileNames).startsWith(one)) return
        for (const [name, file] of Object.entries(bundle)) if (file.type === 'asset') delete bundle[name]
      },
    }
    const files = { 'main.js': uses(''), 'public/hero.png': photo }
    const game = await fixture(files, options)
    const output = ['first', 'second'].map((name) => ({ entryFileNames: `${name}/[name].js` }))
    const built = await game.build({ resolve, plugins: [legacy], build: { rolldownOptions: { output } } })
    expect(built.files.filter((name) => name.endsWith('.js'))).toHaveLength(2)
    expect(await listed(built)).toEqual(['hero.png'])
    const report = game.messages.join('\n')
    expect(report).toContain('knows 1 file, with')
    expect(report).not.toContain('no HTML file')
    expect(report).not.toContain('Another plugin')
  })
})

it('dev has the module, without sizes', async () => {
  const { root } = await fixture({ 'main.js': uses(`import hero from './hero.png'`), 'hero.png': photo })
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    cacheDir: path.join(root, 'node_modules/.vite'),
    server: { middlewareMode: true, ws: false },
    optimizeDeps: { noDiscovery: true },
    resolve,
    plugins: [squeezeGame(options)],
  })
  try {
    const main = await server.transformRequest('/main.js')
    expect(main!.code).toContain('/src/progress.ts')
    const url = /"([^"]+\/src\/progress\.ts)"/.exec(main!.code)![1]!
    expect((await server.transformRequest(url))!.code).toContain('sizeOf')
    expect(await server.transformIndexHtml('/', page())).not.toContain(LIST_ID)
  } finally {
    await server.close()
  }
})

describe('short names', () => {
  it('are different for all files', () => {
    const [one, other] = ['tiles/f4g3ob.png', 'tiles/fbon1o.png']
    expect(shortName(one)).toBe(shortName(other))
    const files = [one, other, 'hero.png'].map((name, bytes) => ({ name, bytes }))
    const list = createList(files)
    expect(list['']).toBe(1)
    for (const { name, bytes } of files) expect(list[shortName(name, 1)]).toBe(bytes)
    expect(createList(files.slice(1))).toEqual({ [shortName(other)]: 1, [shortName('hero.png')]: 2 })
  })

  it('leave files out when there are too many', () => {
    const files = Array.from({ length: 300_000 }, (_, i) => ({
      name: `tiles/${(i * 7919).toString(36)}-${(i * 104_729).toString(36)}.png`,
      bytes: i,
    }))
    const list = createList(files)
    const wrong = files.filter(({ name, bytes }) => (list[shortName(name, list[''])] ?? bytes) !== bytes)
    expect(wrong).toEqual([])
    const missing = files.length - Object.keys(list).filter(Boolean).length
    expect(missing).toBeGreaterThan(0)
    expect(missing).toBeLessThan(100)
  })

  it('are the same for both forms of a letter', () => {
    const list = createList([
      { name: 'é.png', bytes: 1 },
      { name: 'e\u0301.png', bytes: 1 },
    ])
    expect(Object.keys(list)).toHaveLength(1)
  })
})

it('the code for the game is small, and has no other parts', async () => {
  const code = await readFile(path.join(import.meta.dirname, '../src/progress.ts'), 'utf8')
  expect(
    [...code.matchAll(/ from '(.+?)'/g)].map(([, from]) => from).filter((from) => from !== './list.ts'),
  ).toEqual(
    // Only in examples.
    ['pixi.js'],
  )
})
