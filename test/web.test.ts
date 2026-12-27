import { describe, expect, it } from 'vite-plus/test'
import { squeezeGame, squeezeWeb, type WebOptions } from '../src/index.ts'
import { resolveWeb } from '../src/web.ts'
import { ground, png, sprite } from './drawing.ts'
import { fixture, page, type Files } from './helpers.ts'
import { font, triangle, video, wav } from './media.ts'

const files: Files = {
  'index.html': page(
    '/main.js',
    '<img src="/photo.png" alt=""><video src="/film.mp4" controls></video><audio src="/song.wav" controls></audio><link rel="stylesheet" href="/app.css">',
  ),
  'app.css': `@font-face { font-family: Schibsted; src: url('./schibsted.woff2') } body { font-family: Schibsted }`,
  'main.js': `import robot from './robot.glb?url'\nimport data from './data.png'\nconsole.log(robot, data)`,
  'schibsted.woff2': font,
  'photo.png': await png(300, 200, ground),
  'data.png': await png(64, 64, sprite(64)),
  'film.mp4': video(320, 180),
  'song.wav': wav(6),
  'robot.glb': await triangle(),
}

/** What the build of a website prints and creates. */
async function website(options?: WebOptions) {
  const { build, messages } = await fixture(files, [], [squeezeWeb(options)])
  const output = await build()
  return { ...output, html: await output.text('index.html'), printed: messages.join('\n') }
}

describe('squeezeWeb', () => {
  it('makes everything on a website smaller with one line', async () => {
    const { html, files: names, read, printed } = await website()
    expect(html).toContain('<picture>')
    expect(html.match(/<source [^>]*type="video\/mp4[^"]*(?:av01|avc1)/g)).toHaveLength(2)
    expect(html).toMatch(/<source [^>]*type="audio\/webm/)
    expect(printed).toMatch(/squeeze-images\] 1 image/)
    expect(printed).toMatch(/squeeze-fonts\] 1 font, .*-\d+%/)
    expect(printed).toMatch(/squeeze-3d\] 1 model, .*-\d+%/)
    expect(printed).toMatch(/squeeze-video\] 1 video, .*-\d+%/)
    expect(printed).toMatch(/squeeze-audio\] 1 sound, .*-\d+%/)
    // The letters that the page needs are in a file of their own.
    expect(names.filter((name) => name.endsWith('.woff2')).length).toBeGreaterThan(1)
    // Scripts can read numbers from an image, and only the game looks at what is in it.
    expect((await read(/data-.*\.png$/)).equals(files['data.png'] as Buffer)).toBe(true)
  })

  it('leaves parts alone that are off, and passes settings on', async () => {
    const {
      html,
      files: names,
      printed,
    } = await website({
      images: { formats: ['webp'] },
      fonts: { characters: 'all' },
      models: false,
      audio: false,
      video: false,
      report: 'verbose',
    })
    expect(html).toMatch(/\.webp/)
    expect(html).not.toMatch(/\.avif/)
    expect(html).toMatch(/<audio src="[^"]+\.wav"/)
    expect(html).toMatch(/<video src="[^"]+\.mp4"/)
    expect(names.filter((name) => name.endsWith('.woff2'))).toHaveLength(1)
    expect(printed).not.toMatch(/squeeze-(?:3d|audio|video)\]/)
  })

  it('works next to squeezeGame() without doing anything twice', async () => {
    const one = await website()
    const { build, messages } = await fixture(files, [], [squeezeWeb(), squeezeGame()])
    const both = await build()
    const html = await both.text('index.html')
    expect(html.match(/<picture>/g)).toHaveLength(1)
    expect(html.match(/<source /g)).toHaveLength(one.html.match(/<source /g)!.length)
    for (const type of ['.glb', '.woff2', '.mp4', '.webm', '.m4a']) {
      const amount = (names: string[]): number => names.filter((name) => name.endsWith(type)).length
      expect([type, amount(both.files)]).toEqual([type, amount(one.files)])
    }
    expect(messages.join('\n')).toMatch(/plugin-squeeze\] /)
  })
})

describe('the options of squeezeWeb', () => {
  it('have defaults for websites', () => {
    expect(resolveWeb({}, {})).toMatchObject({
      images: {},
      fonts: { characters: 'split' },
      models: { mode: 'safe' },
      audio: {},
      video: {},
      onError: 'fail',
      report: 'summary',
      disabled: false,
    })
  })

  it.each([
    [{ image: true }, 'images'],
    [{ budget: 'poki' }, 'budget'],
    [{ onError: 'ignore' }, '"onError" must be one of'],
    [{ concurrency: 0 }, '"concurrency"'],
    [{ images: 'webp' }, '"images"'],
  ])('rejects %j', (options, message) => {
    expect(() => resolveWeb(options as WebOptions, {})).toThrow(message)
  })

  it('reads its own environment variables', () => {
    const env = { SQUEEZEKIT_WEB_CACHE_DIR: '/tmp/a', SQUEEZEKIT_WEB_CONCURRENCY: '3' }
    expect(resolveWeb({ cacheDir: 'b' }, env)).toMatchObject({ cacheDir: '/tmp/a', concurrency: 3 })
    expect(resolveWeb({}, { SQUEEZEKIT_WEB_DISABLE: '1' }).disabled).toBe(true)
    expect(resolveWeb({}, { SQUEEZEKIT_GAME_DISABLE: '1' }).disabled).toBe(false)
  })
})
