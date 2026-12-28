import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import vm from 'node:vm'
import {
  build as viteBuild,
  createLogger,
  createServer,
  type InlineConfig,
  type Plugin,
  type PluginOption,
} from 'vite'
import { describe, expect, it } from 'vite-plus/test'
import { squeezeGame, squeezeWeb, type GameOptions } from '../src/index.ts'
import { LIST_ID } from '../src/list.ts'
import { decodersIn, type Decoder } from '../src/needs.ts'
import { ground, png, sprite } from './drawing.ts'
import { fixture, page, type Files, type Output } from './helpers.ts'
import { splats, triangle, wav } from './media.ts'

const photo = await png(300, 200, ground)
const far = await png(200, 200, ground)
const ball = await png(128, 128, sprite(128))
const robot = await triangle()
/** The same model with another content, so that both are in the output. */
const variant = (letter: string): Buffer =>
  Buffer.from(robot.toString('latin1').replace('Triangle', `Triangl${letter}`), 'latin1')

/** Code for a page that starts the worker in `game.js`. */
const starts = `new Worker(new URL('./game.js', import.meta.url), { type: 'module' })`
const off: GameOptions = { images: false, fonts: false, models: false, audio: false, video: false }
const packages = (...names: string[]): string =>
  JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, '*'])) })
const formats: [string, InlineConfig][] = [
  ['iife', { worker: { format: 'iife' } }],
  ['es', { worker: { format: 'es' } }],
]

/** The names of files in the output, without hashes. */
const named = ({ files }: Output, pattern: RegExp): string[] =>
  files
    .filter((name) => pattern.test(name))
    .map((name) => path.posix.basename(name).replace(/-[\w-]{8}\./, '.'))
    .toSorted()
const decodersOf = async ({ read }: Output, name: string | RegExp): Promise<Decoder[]> =>
  decodersIn((await read(name)).toString('latin1'))

describe('textures', () => {
  it.each(formats)('gives workers the same files as the page, in %s', async (_, config) => {
    const { build, messages } = await fixture(
      {
        'main.js': `import photo from './photo.png'; console.log(photo); ${starts}`,
        'game.js': `import photo from './photo.png'
          import only from './only.png'
          import raw from './only.png?raw'
          console.log(photo, only, raw.length, new URL('./far.png', import.meta.url).href)`,
        'photo.png': photo,
        'only.png': ball,
        'far.png': far,
      },
      off,
    )
    const output = await build({ base: './', ...config })
    expect(named(output, /\.(?:png|webp)$/)).toEqual(['far.webp', 'only.webp', 'photo.webp'])
    const code = await output.text(/game-.*\.js$/)
    for (const name of ['far', 'only', 'photo']) expect(code).toMatch(new RegExp(`${name}-[\\w-]{8}\\.webp`))
    const printed = messages.join('\n')
    expect(printed).toMatch(/Textures +3 files from scripts/)
    // Each file counts once, under its own name.
    expect(printed).toMatch(/Graphics memory +620\.7 kB when all is loaded: 3 textures/)
    for (const line of ['photo.png  320.0 kB', 'only.png  87.4 kB', 'far.png  213.3 kB']) {
      expect(printed).toContain(line)
    }
  })

  it('knows a file twice when only the page gives it another name', async () => {
    const { build, messages } = await fixture(
      {
        'main.js': `import photo from './photo.png'; console.log(photo); ${starts}`,
        'game.js': `import photo from './photo.png'; console.log(photo)`,
        'photo.png': photo,
      },
      off,
    )
    const assetFileNames = 'media/[name]-[hash][extname]'
    const output = await build({ build: { rolldownOptions: { output: { assetFileNames } } } })
    expect(named(output, /\.webp$/)).toEqual(['photo.webp', 'photo.webp'])
    expect(messages.join('\n')).toContain('320.0 kB when all is loaded: 1 texture 320.0 kB')
  })

  it('reaches workers of workers, shared ones, and those that several pages start', async () => {
    const { build, messages } = await fixture(
      {
        'main.js': `import Shared from './shared.js?sharedworker'; new Shared(); ${starts}`,
        'shared.js': `import photo from './photo.png'; console.log('shared', photo)`,
        'game.js': `new Worker(new URL('./inner.js', import.meta.url), { type: 'module' })`,
        'inner.js': `import photo from './photo.png'; import ball from './ball.png'; console.log('inner', photo, ball)`,
        'photo.png': photo,
        'ball.png': ball,
      },
      off,
    )
    const output = await build({ worker: { format: 'es' } })
    expect(named(output, /\.(?:png|webp)$/)).toEqual(['ball.webp', 'photo.webp'])
    expect(messages.join('\n')).toMatch(/Textures +2 files .*2 created[^]*Graphics memory .*: 2 textures/)
  })

  it('works next to other plugins for workers, and twice', async () => {
    const seen: string[] = []
    const own: Plugin = {
      name: 'own',
      transform: (code, id) => {
        if (id.endsWith('game.js')) seen.push(id)
        return code.replace('MY_TEXT', '"mine"')
      },
    }
    const files: Files = {
      'main.js': starts,
      'game.js': `import photo from './photo.png'; import atlas from './tiles?atlas'; console.log(MY_TEXT, photo, atlas)`,
      'photo.png': photo,
      'tiles/a.png': photo,
    }
    const { build, messages } = await fixture(files, [off, off])
    const plugins = (): PluginOption[] => [own, squeezeGame(off)]
    for (const worker of [{ plugins: () => [own] }, { plugins }]) {
      const output = await build({ worker })
      expect(named(output, /\.(?:png|webp)$/)).toEqual(['photo.webp', 'tiles.webp'])
      expect(await output.text(/game-.*\.js$/)).toContain('mine')
    }
    expect(seen).toHaveLength(2)
    expect(messages.join('\n')).not.toContain('WARN')
  })
})

describe('atlases', () => {
  const files = async (): Promise<Files> => ({
    'main.js': starts,
    'game.js': `import atlas from './ui@2x?atlas'; self.start = () => atlas`,
    'ui@2x/a.png': await png(100, 100, sprite(100)),
    'ui@2x/b.png': ball,
  })
  /** Runs the code of a worker, as if the page then sent a message with its screen. */
  const play = async ({ text }: Output, devicePixelRatio?: number) => {
    const self = {
      location: { href: 'https://games.example/assets/game.js' },
      URL,
      devicePixelRatio: undefined as unknown,
    }
    const scope = vm.createContext(Object.assign(self, { self }))
    vm.runInContext(await text(/game-.*\.js$/), scope)
    self.devicePixelRatio = devicePixelRatio
    const atlas = (self as unknown as { start(): never }).start() as {
      pages: { image: string; meta: { scale: number } }[]
      textures: { image: string; frames: object[] }[]
    }
    expect(atlas.pages).toBe(atlas.pages)
    expect(atlas.textures).toBe(atlas.textures)
    expect(atlas.textures[0]!.frames).toHaveLength(2)
    return atlas.pages[0]!
  }

  it('work, and use the screen that the page tells them', async () => {
    const { build, messages } = await fixture(await files(), { ...off, textures: { smallScreens: true } })
    const output = await build({ ...formats[0]![1], build: { assetsInlineLimit: 0 } })
    const [large, small] = [await play(output, 2), await play(output, 1)]
    expect([large.meta.scale, small.meta.scale]).toEqual([2, 1])
    expect(large.image).not.toBe(small.image)
    // Without any message, the pictures are sharp everywhere.
    expect((await play(output)).image).toBe(large.image)
    const printed = messages.join('\n')
    expect(printed).toMatch(/Atlases +2 images in 1 file/)
    // Players load one of the two pages.
    const sizes = await Promise.all(
      [large, small].map(async ({ image }) => (await output.read(image.slice(1))).length),
    )
    expect(printed).toMatch(/Start +between/)
    expect(sizes[1]).toBeLessThan(sizes[0]!)
  })

  it('work when the plugin is turned off', async () => {
    process.env['SQUEEZEKIT_GAME_DISABLE'] = '1'
    try {
      const { build } = await fixture(await files())
      const output = await build(formats[0]![1])
      expect(named(output, /\.png$/)).toEqual(['ui-2x.png'])
      await play(output)
    } finally {
      delete process.env['SQUEEZEKIT_GAME_DISABLE']
    }
  })

  it('work in dev', async () => {
    const { root } = await fixture(await files())
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [squeezeGame(off)],
      server: { middlewareMode: true, ws: false, watch: null },
    })
    try {
      const result = await server.transformRequest('/game.js?worker_file&type=module')
      expect(result?.code).toContain('/ui@2x?atlas')
      expect((await server.transformRequest('/ui@2x?atlas'))?.code).toContain('createAtlas')
    } finally {
      await server.close()
    }
  })

  it('stop the build when an inlined worker could not load them', async () => {
    const inlined = { 'main.js': `import Game from './game.js?worker&inline'; new Game()` }
    const { build, root } = await fixture({ ...(await files()), ...inlined }, off)
    await expect(build()).rejects.toThrow(/game\.js is a part of another script.*ui@2x/)
    await writeFile(
      path.join(root, 'main.js'),
      `new Worker(new URL('./outer.js', import.meta.url), { type: 'module' })`,
    )
    await writeFile(path.join(root, 'outer.js'), inlined['main.js'])
    await expect(build({ worker: { format: 'es' } })).rejects.toThrow(/game\.js is a part of another script/)
    await writeFile(path.join(root, 'main.js'), inlined['main.js'])
    // With a whole URL, or as a part of the script, they work.
    await expect(build({ base: 'https://cdn.example/game/' })).resolves.toBeDefined()
    await writeFile(path.join(root, 'ui@2x/b.png'), await png(8, 8, sprite(8)))
    await writeFile(path.join(root, 'ui@2x/a.png'), await png(9, 9, sprite(9)))
    const { scripts } = await build()
    expect(await scripts()).toContain('data:image/webp')
  })
})

describe('sounds', () => {
  const files: Files = {
    'main.js': starts,
    'game.js': `import song from './song.wav'; import effects from './effects?sprite'; console.log(song, effects)`,
    'song.wav': wav(6),
    'effects/a.wav': wav(0.5),
    'effects/b.wav': wav(0.5),
  }

  it('get smaller, and sound sprites work', async () => {
    const { build, messages } = await fixture(files, { ...off, audio: true })
    const output = await build()
    expect(named(output, /\.(?:wav|m4a|webm|mp3|ogg)$/)).toHaveLength(2)
    expect(await output.text(/game-.*\.js$/)).toMatch(/song-[\w-]{8}\.m4a/)
    const printed = messages.join('\n')
    expect(printed.match(/squeeze-audio\] /g)).toHaveLength(1)
    expect(printed).toMatch(/Sound memory .*: 2 sounds[^]*song\.wav/)
  })

  it('explains that a sound sprite needs ffmpeg', async () => {
    const { PATH } = process.env
    process.env['PATH'] = ''
    try {
      const { build } = await fixture(files, { ...off, audio: { onError: 'warn' } })
      await expect(build()).rejects.toThrow(/Without ffmpeg.*effects/)
    } finally {
      process.env['PATH'] = PATH
    }
  })
})

describe('models', () => {
  const three = `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
    import robot from './robot.glb?url'
    new GLTFLoader().load(robot, console.log)
    console.log(new URL('./other.glb', import.meta.url).href)`
  const files: Files = {
    'package.json': packages('three'),
    'main.js': starts,
    'game.js': three,
    'robot.glb': robot,
    'other.glb': variant('o'),
    'public/level.glb': variant('l'),
  }
  const models: GameOptions = { ...off, models: true }
  const each = (output: Output): Promise<Decoder[][]> =>
    Promise.all(['level.glb', /robot-.*glb$/, /other-.*glb$/].map((name) => decodersOf(output, name)))

  it.each(formats)('get smaller when the engine can open them there, in %s', async (_, config) => {
    const { build, messages } = await fixture(files, models)
    const output = await build(config)
    expect(await each(output)).toEqual([['Meshopt'], ['Meshopt'], ['Meshopt']])
    expect(await output.text(/game-.*\.js$/)).toMatch(/setMeshoptDecoder\(\w+\)/)
    const printed = messages.join('\n')
    expect(printed.match(/squeeze-3d\] 3 models/g)).toHaveLength(1)
    expect(printed).not.toContain('stay as they are')
  })

  it('stay as they are when a decoder does not work in a worker', async () => {
    const { build, messages } = await fixture(files, { ...off, models: { mode: 'full' } })
    const output = await build()
    expect(await each(output)).toEqual([[], [], []])
    const printed = messages.join('\n')
    expect(printed).toContain(
      'because three.js cannot use a KTX2 decoder in a worker: other.glb, public/level.glb, robot.glb. Settings',
    )
    expect(printed).toContain("models: { models: { '**/other.glb': { textures: 'webp' } } }")
    expect(output.files.filter((name) => name.endsWith('.glb'))).toHaveLength(3)
  })

  it('can be splats too', async () => {
    const { build, messages } = await fixture(
      {
        'package.json': packages('playcanvas'),
        'main.js': starts,
        'game.js': `import garden from './garden.ply?url'
          console.log(garden, new URL('./house.ply', import.meta.url).href)`,
        'garden.ply': splats(1000),
        'house.ply': splats(2000),
        'public/street.ply': splats(3000),
      },
      models,
    )
    const output = await build()
    for (const [name, count] of [
      [/garden-.*ply$/, 1000],
      [/house-.*ply$/, 2000],
      ['street.ply', 3000],
    ] as const) {
      const file = (await output.read(name)).toString('latin1')
      expect(file).toContain(`element vertex ${count}\nproperty uint packed_position`)
    }
    expect(output.files.filter((name) => name.endsWith('.ply'))).toHaveLength(3)
    expect(messages.join('\n').match(/3 files with splats/g)).toHaveLength(1)
  })

  it('tell what to do with Babylon.js', async () => {
    const babylon = (robotFrom: string): Files => ({
      ...files,
      'package.json': packages('@babylonjs/core'),
      'game.js': `import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader'
        import '@babylonjs/loaders/glTF'
        import other from './other.glb?url'
        ${robotFrom === 'game' ? `import robot from './robot.glb?url'; console.log(robot)` : ''}
        console.log(ImportMeshAsync, other)`,
      ...(robotFrom === 'main' && {
        'main.js': `import robot from './robot.glb?url'; ${starts}.postMessage(robot)`,
      }),
    })
    const inGame = await fixture(babylon('game'), models)
    expect(await each(await inGame.build())).toEqual([[], [], []])
    expect(inGame.messages.join('\n')).toMatch(
      /Babylon\.js cannot use a Meshopt decoder.*geometry: 'quantize'/,
    )

    const inPage = await fixture(babylon('main'), models)
    expect(await each(await inPage.build())).toEqual([[], ['Meshopt'], []])
    expect(inPage.messages.join('\n')).toContain('The page imports robot.glb, but a worker opens')

    const settings = await fixture(babylon('game'), {
      ...off,
      models: { models: { '**/*.glb': { geometry: 'quantize' } } },
    })
    const output = await settings.build()
    expect((await output.read(/robot-.*glb$/)).length).toBeLessThan(robot.length)
    expect(settings.messages.join('\n')).not.toMatch(/stay as they are|but a worker/)
  })

  it('stay as they are with the plugin twice', async () => {
    const full: GameOptions = { ...off, models: { mode: 'full' } }
    const { build } = await fixture(files, [full, full])
    expect(await each(await build())).toEqual([[], [], []])
  })

  it('say when the worker has no engine', async () => {
    const code = `import robot from './robot.glb?url'; fetch(robot).then(console.log)`
    const { build, messages } = await fixture({ ...files, 'game.js': code }, models)
    await build()
    expect(messages.join('\n')).toContain(
      'game.js imports robot.glb, and only an engine can open the new file',
    )
  })

  it('also restore .gltf files in public/', async () => {
    const text = robot.toString('latin1', 20, 20 + robot.readUInt32LE(12))
    const data = robot.subarray(28 + robot.readUInt32LE(12))
    const json = JSON.parse(text)
    json.buffers[0].uri = 'level.bin'
    const { build } = await fixture(
      { ...files, 'public/a/level.gltf': JSON.stringify(json), 'public/a/level.bin': data },
      { ...off, models: { mode: 'full' } },
    )
    const output = await build()
    expect(JSON.parse(await output.text('a/level.gltf'))).toEqual(json)
    expect(output.files.filter((name) => name.startsWith('a/')).toSorted()).toEqual([
      'a/level.bin',
      'a/level.gltf',
    ])
  })

  it('work in an inlined worker when they need no other file', async () => {
    const code = `import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'; onmessage = ({ data }) => new GLTFLoader().load(data, console.log)`
    const inlined: Files = {
      ...files,
      'main.js': `import Game from './game.js?worker&inline'; import robot from './robot.glb?url'; new Game().postMessage(new URL(robot, location.href).href)`,
      'game.js': code,
    }
    const small = await fixture(inlined, models)
    const output = await small.build({ base: './' })
    expect(await output.scripts()).toContain('setMeshoptDecoder')
    expect(await decodersOf(output, 'level.glb')).toEqual(['Meshopt'])
    const full = await fixture(inlined, { ...off, models: { mode: 'full' } })
    const larger = await full.build({ base: './' })
    expect(larger.files.filter((name) => name.includes('basis'))).toEqual([])
    expect(await decodersOf(larger, 'level.glb')).toEqual([])
    expect(full.messages.join('\n')).toContain('a worker inside of another script cannot load')
    const babylon = await fixture(
      {
        ...inlined,
        'package.json': packages('@babylonjs/core'),
        'game.js': `import '@babylonjs/loaders/glTF'; import '@babylonjs/core/Meshes/Compression/meshoptCompression'`,
      },
      { ...off, models: { textures: 'webp' }, offline: false },
    )
    const { files: names } = await babylon.build({ base: './' })
    expect(names.filter((name) => name.includes('meshopt'))).toEqual([])
  })
})

describe('files from other servers', () => {
  const draco = `import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
    import { DracoDecoder } from '@babylonjs/core/Meshes/Compression/dracoDecoder'
    const loader = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')
    console.log(loader, DracoDecoder, 'https://unpkg.com/not-installed@1/a.js')`
  const options: GameOptions = { ...off, offline: 'all', budget: { otherServers: false } }

  it.each(formats)('come from the build in a worker too, in %s', async (_, config) => {
    const { build, messages } = await fixture({ 'main.js': starts, 'game.js': draco }, options)
    const output = await build({ base: './', ...config })
    const code = await output.text(/game-.*\.js$/)
    expect(code).not.toMatch(/www\.gstatic|_DefaultCdnUrl\}?\/draco/)
    const folder = output.files.find((name) => /draco-\w{8}\/draco_decoder\.wasm$/.test(name))!
    expect(code).toContain(path.posix.basename(path.posix.dirname(folder)))
    expect(output.files.some((name) => name.startsWith('assets/draco_wasm_wrapper_gltf-'))).toBe(true)
    const printed = messages.join('\n')
    expect(printed).toMatch(/squeeze\] The game does not fit into its budget:\n[^\n]*unpkg\.com[^\n]*\.$/)
    expect(printed).toContain('game.js loads https://unpkg.com/not-installed@1/a.js')
  })

  it('are in the report when an inlined worker still needs them', async () => {
    const main = `import Game from './game.js?worker&inline'; new Game()`
    const { build, messages } = await fixture({ 'main.js': main, 'game.js': draco }, options)
    const output = await build({ base: './' })
    expect(output.files.some((name) => /draco-|_gltf-/.test(name))).toBe(false)
    expect(messages.join('\n')).toContain('game.js loads https://www.gstatic.com/draco/')
  })

  it('leaves decoders out that no file needs, and says so once', async () => {
    const files = {
      'main.js': `import './game.js'; ${starts}`,
      'game.js': draco.replace(/const loader[^\n]*/, 'const loader = 0'),
    }
    const { build, messages } = await fixture(files, off)
    await build()
    expect(messages.join('\n')).toMatch(/Left out +decoders that no file needs: Draco\. /)
  })
})

describe('report', () => {
  const files: Files = {
    'main.js': starts,
    'game.js': `import photo from './photo.png'; import { twice } from './shared.js'; import('./later.js'); console.log(twice(photo))`,
    'shared.js': `export const twice = (text) => text + ${JSON.stringify('0123456789'.repeat(300))}`,
    'later.js': `import far from './far.png'; console.log('later', far)`,
    'photo.png': photo,
    'far.png': far,
  }

  it('says how much a worker adds to the start', async () => {
    const groups = [{ name: 'shared', test: /shared\.js$/ }]
    const config: InlineConfig = {
      worker: { format: 'es', rolldownOptions: { output: { codeSplitting: { groups } } } },
    }
    const without = await fixture(files, { ...off, initial: ['photo.png'] })
    await without.build(config)
    expect(without.messages.join('\n')).toMatch(
      /Start .*\n +without the worker game\.js, [\d.]+ k?B\. "initial"/,
    )

    const added = await fixture(files, { ...off, initial: ['photo.png', 'game.js'], report: 'verbose' })
    const output = await added.build(config)
    const printed = added.messages.join('\n')
    expect(printed).not.toMatch(/without the worker|no file matches/)
    const start = ['index.html', /index-.*js/, /game-.*js/, /shared-.*js/, /photo-.*webp/]
    const bytes = (await Promise.all(start.map((name) => output.read(name)))).reduce(
      (sum, { length }) => sum + length,
      0,
    )
    expect(printed).toContain(`Start            ${(bytes / 1000).toFixed(1)} kB`)
  })

  it('leaves out workers that no code starts', async () => {
    const unused = {
      ...files,
      'main.js': `import Game from './game.js?worker'; export const start = () => new Game()`,
      'index.html': page('/entry.js'),
      'entry.js': `import * as main from './main.js'; console.log(1)`,
    }
    const { build, messages } = await fixture(unused, { ...off, initial: ['index.html'] })
    const output = await build()
    expect(named(output, /game|webp/)).toEqual([])
    expect(messages.join('\n')).not.toMatch(/without the worker|Graphics memory/)
  })
})

describe('sizes for a progress bar', () => {
  const progress = JSON.stringify(path.join(import.meta.dirname, '../src/progress.ts'))
  const worker = `import { createProgress, setSizes } from ${progress}
    import photo from './photo.png'
    onmessage = ({ data }) => { setSizes(data); createProgress([photo, 'enemy.png'], console.log) }`
  const files: Files = {
    'main.js': `import { getSizes } from ${progress}; ${starts}.postMessage(getSizes())`,
    'game.js': worker,
    'photo.png': photo,
    'public/enemy.png': ball,
  }

  it('contain the files of a worker, and not its scripts', async () => {
    const { build, messages } = await fixture(files, off)
    const output = await build()
    expect(await output.text('index.html')).toContain(`id="${LIST_ID}"`)
    const printed = messages.join('\n')
    expect(printed).toMatch(/Progress bar +knows 2 files/)
    expect(printed).not.toContain('getSizes')
  })

  it('warns when the page does not send them', async () => {
    const { build, messages } = await fixture({ ...files, 'main.js': starts }, off)
    const output = await build()
    expect(await output.text('index.html')).not.toContain(LIST_ID)
    expect(messages.join('\n')).toMatch(/game\.js uses .*progress".*getSizes\(\)/)
  })
})

it('works with squeezeWeb()', async () => {
  const { build, messages } = await fixture(
    {
      'package.json': packages('three'),
      'main.js': starts,
      'game.js': `import robot from './robot.glb?url'; import song from './song.wav'; import photo from './photo.png'
        import effects from './effects?sprite'
        import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
        console.log(robot, song, photo, effects, GLTFLoader)`,
      'robot.glb': robot,
      'song.wav': wav(6),
      'photo.png': photo,
      'effects/a.wav': wav(0.5),
      'public/level.glb': variant('l'),
    },
    [],
    [squeezeWeb({ models: { mode: 'full' } })],
  )
  const output = await build()
  // Scripts can read numbers from an image, and only the game looks at what is in it.
  expect(named(output, /\.(?:png|webp|glb|m4a|wav)$/)).toEqual([
    'effects.m4a',
    'level.glb',
    'photo.png',
    'robot.glb',
    'song.m4a',
  ])
  expect(await decodersOf(output, /robot-/)).toEqual([])
  expect(await decodersOf(output, 'level.glb')).toEqual([])
  expect(messages.join('\n')).toContain(
    'three.js cannot use a KTX2 decoder in a worker: public/level.glb, robot.glb',
  )

  const safe = await fixture(
    {
      'main.js': starts,
      'game.js': `import robot from './robot.glb?url'; console.log(robot)`,
      'robot.glb': robot,
    },
    [],
    [squeezeWeb()],
  )
  expect((await (await safe.build()).read(/robot-/)).length).toBeLessThan(robot.length / 2)
})

it('gives a server and browsers the same files', async () => {
  const { build } = await fixture(
    {
      'main.js': `import Game from './game.js?worker'; import url from './game.js?worker&url'; export const start = () => [new Game(), url]`,
      'game.js': `import photo from './photo.png'; console.log(photo)`,
      'photo.png': photo,
    },
    off,
  )
  const client = await build({
    build: { rolldownOptions: { input: 'main.js', preserveEntrySignatures: 'strict' } },
  })
  const server = await build({ build: { ssr: 'main.js', outDir: 'server', ssrEmitAssets: true } })
  const [first, second] = [client, server].map(({ files }) =>
    files.filter((name) => /webp|game-/.test(name)).toSorted(),
  )
  expect(second).toEqual(first)
  expect(first).toHaveLength(2)
})

it('keeps what it knows about workers in watch mode', async () => {
  const { root } = await fixture({
    'main.js': `console.log(1); ${starts}`,
    'game.js': `import photo from './photo.png'; import atlas from './ui@2x?atlas'; console.log(photo, atlas)`,
    'photo.png': photo,
    'ui@2x/a.png': photo,
  })
  const outDir = path.join(root, 'dist')
  const messages: string[] = []
  const customLogger = createLogger('info')
  customLogger.info = customLogger.warn = (message) => void messages.push(message)
  const watcher = (await viteBuild({
    root,
    configFile: false,
    customLogger,
    logLevel: 'warn',
    plugins: [squeezeGame({ ...off, report: 'verbose', textures: { smallScreens: true } })],
    build: { outDir, watch: {} },
  })) as unknown as {
    on(event: 'event', listener: (event: { code: string }) => void): void
    close(): Promise<void>
  }
  /** What the report says after each change. */
  const reports: string[] = []
  const changes = [
    () => writeFile(path.join(root, 'main.js'), `console.log(2); ${starts}`),
    () => writeFile(path.join(root, 'ui@2x/b.png'), ball),
  ]
  await new Promise<void>((resolve, reject) => {
    const check = async (): Promise<void> => {
      const report = messages.findLast((text) => /\n +Start /.test(text)) ?? ''
      const lines = report.split('\n').filter((line) => /Textures|Atlases|memory|x\d+/.test(line))
      reports.push(lines.join('\n').replace(/\d+ created, \d+ from cache/, ''))
      const next = changes[reports.length - 1]
      if (next) await next()
      else resolve()
    }
    let quiet: NodeJS.Timeout | undefined
    watcher.on('event', ({ code }) => {
      if (code === 'ERROR') reject(new Error('the build failed'))
      // The file system can report the new files of this test late, and Vite then builds everything twice.
      clearTimeout(quiet)
      if (code === 'END') quiet = setTimeout(() => check().catch(reject), 400)
    })
  })
  await watcher.close()
  const [first, second, third] = reports
  expect(first).toMatch(/Graphics memory .*: 2 textures[^]*ui@2x  330\.8 kB[^]*photo\.png  320\.0 kB/)
  expect(second).toBe(first)
  expect(third).toMatch(/Graphics memory .*: 2 textures[^]*ui@2x  544\.8 kB[^]*photo\.png  320\.0 kB/)
})
