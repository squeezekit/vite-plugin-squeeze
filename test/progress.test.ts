import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { LIST_ID } from '../src/list.ts'
import { createList } from '../src/sizes.ts'

/** Loads the code that runs in a game, on a page with these files. Without them, this is `vite dev`. */
async function open(files?: Record<string, number>, baseURI = 'https://games.example/one/index.html') {
  const list = files && createList(Object.entries(files).map(([name, bytes]) => ({ name, bytes })))
  const textContent = JSON.stringify(list)
  const getElementById = (id: string) => (list && id === LIST_ID ? { textContent } : null)
  vi.stubGlobal('document', { baseURI, getElementById })
  vi.resetModules()
  return import('../src/progress.ts')
}
afterEach(() => vi.unstubAllGlobals())

describe('sizeOf', () => {
  it('finds a file in all forms of its URL', async () => {
    const { sizeOf } = await open({
      'assets/robot-Ab_12-xy.glb': 5,
      'levels/1.json': 7,
      '1.json': 8,
      'my level/é & 100%.png': 9,
    })
    for (const url of [
      'assets/robot-Ab_12-xy.glb',
      './assets/robot-Ab_12-xy.glb',
      '/one/assets/robot-Ab_12-xy.glb',
      '../assets/robot-Ab_12-xy.glb',
      'https://games.example/one/assets/robot-Ab_12-xy.glb',
      'https://cdn.example/v1.2/assets/robot-Ab_12-xy.glb?v=1#scene',
      '//cdn.example/assets/robot-Ab_12-xy.glb',
    ]) {
      expect([url, sizeOf(url)]).toEqual([url, 5])
    }
    expect(sizeOf('/one/levels/1.json')).toBe(7)
    expect(sizeOf('/one/1.json')).toBe(8)
    expect(sizeOf('my%20level/%C3%A9%20&%20100%25.png')).toBe(9)
    // The same letter in another form of Unicode, as macOS writes it.
    expect(sizeOf(encodeURI('my level/e\u0301 & 100%.png'))).toBe(9)
  })

  it('adds files up, and says when it does not know one', async () => {
    const { sizeOf } = await open({ 'ui.json': 100, 'ui.png': 2000, 'empty.bin': 0 })
    expect(sizeOf(['ui.json', 'ui.png'])).toBe(2100)
    expect(sizeOf(new Set(['ui.json', 'empty.bin']))).toBe(100)
    expect(sizeOf([])).toBe(0)
    expect(sizeOf(['ui.json', 'missing.png'])).toBeUndefined()
    for (const url of ['missing.png', 'my-ui.json', 'ui.json/x', '', 'http://', '50%.png']) {
      expect([url, sizeOf(url)]).toEqual([url, undefined])
    }
  })

  it('reads a list whose names need a seed', async () => {
    const { sizeOf } = await open({ 'tiles/f4g3ob.png': 1, 'tiles/fbon1o.png': 2 })
    expect([sizeOf('tiles/f4g3ob.png'), sizeOf('tiles/fbon1o.png')]).toEqual([1, 2])
  })

  it('counts nothing for files that are a part of a script', async () => {
    const { sizeOf } = await open({ 'ui.json': 100 })
    expect(sizeOf(['data:image/png;base64,AAAA', 'blob:https://games.example/1', 'ui.json'])).toBe(100)
  })

  it('knows nothing in dev, and does not need a browser', async () => {
    const { sizeOf } = await open()
    expect(sizeOf('ui.json')).toBeUndefined()
    vi.stubGlobal('document', undefined)
    vi.resetModules()
    const { sizeOf: onServer, createProgress } = await import('../src/progress.ts')
    expect(onServer('ui.json')).toBeUndefined()
    const seen: number[] = []
    const progress = createProgress(['a.png', 'b.png'], (share) => seen.push(share))
    progress.done('b.png')
    progress.done('a.png')
    expect(seen).toEqual([0, 0.5, 1])
  })
})

describe('createProgress', () => {
  it('counts bytes, and is only full when all files are done', async () => {
    const { createProgress } = await open({ 'big.glb': 900, 'small.png': 100 })
    const seen: number[] = []
    const { loaded, done } = createProgress(['big.glb', 'small.png'], (share) => seen.push(share))
    expect(seen).toEqual([0])
    loaded('big.glb', 450)
    done('small.png')
    loaded('big.glb', 900)
    expect(seen).toEqual([0, 0.45, 0.55, 0.999])
    done('big.glb')
    expect(seen.at(-1)).toBe(1)
  })

  it('never goes back, and never gets too large', async () => {
    const { createProgress } = await open({ 'a.glb': 100, 'b.png': 100 })
    const seen: number[] = []
    const { loaded, done } = createProgress(['a.glb', 'b.png', 'a.glb'], (share) => seen.push(share))
    loaded('a.glb', 60)
    // It starts again after an error.
    loaded('a.glb', 0)
    loaded('a.glb', 20)
    // An old file from the cache of the browser can be larger.
    loaded('a.glb', 5000)
    loaded('a.glb', Number.NaN)
    done('a.glb')
    done('a.glb')
    loaded('a.glb', 100)
    done('b.png')
    done('b.png')
    expect(seen).toEqual([0, 0.3, 0.495, 0.5, 1])
  })

  it('knows a file in another form of its URL, and ignores others', async () => {
    const { createProgress } = await open({ 'a.png': 1, 'b.png': 1, 'decoder.wasm': 9 })
    const seen: number[] = []
    const { loaded, done } = createProgress(['a.png', '/one/b.png'], (share) => seen.push(share))
    done('decoder.wasm')
    loaded('decoder.wasm', 5)
    done('blob:https://games.example/1')
    done('https://games.example/one/a.png')
    done('./b.png')
    expect(seen).toEqual([0, 0.5, 1])
  })

  it('counts an unknown file as much as the others on average', async () => {
    const { createProgress } = await open({ 'a.png': 100, 'b.png': 201 })
    const seen: number[] = []
    const files = ['a.png', 'b.png', 'https://other.example/c.png']
    const { loaded, done } = createProgress(files, (share) => seen.push(share))
    done(files[2]!)
    expect(seen).toEqual([0, 151 / 452])
    loaded('a.png', 50.7)
    done('a.png')
    done('b.png')
    expect(seen.at(-1)).toBe(1)
  })

  it('counts files in dev', async () => {
    const { createProgress } = await open()
    const seen: number[] = []
    const { loaded, done } = createProgress(['a.glb', 'b.png'], (share) => seen.push(share))
    loaded('a.glb', 123_456)
    expect(seen).toEqual([0])
    done('a.glb')
    done('b.png')
    expect(seen).toEqual([0, 0.5, 1])
  })

  it('is full at once when there is nothing to load', async () => {
    const { createProgress } = await open({ 'a.png': 1 })
    const seen: number[] = []
    createProgress([], (share) => seen.push(share)).done('a.png')
    createProgress(['data:image/png;base64,AAAA'], (share) => seen.push(share)).done(
      'data:image/png;base64,AAAA',
    )
    expect(seen).toEqual([1, 1])
  })

  it('works with methods that a loader calls on its own', async () => {
    const { createProgress } = await open({ 'a.png': 1 })
    const manager: { onProgress?: (url: string, loaded: number, total: number) => void } = {}
    const onChange = vi.fn()
    manager.onProgress = createProgress(['a.png'], onChange).done
    manager.onProgress('a.png', 1, 1)
    expect(onChange).toHaveBeenLastCalledWith(1)
  })
})

describe('in a worker', () => {
  /** Loads the code that runs in a game in a worker, which has no page. */
  const openWorker = async (sizes?: object) => {
    vi.stubGlobal('document', undefined)
    vi.stubGlobal('location', { href: 'https://games.example/one/assets/game.js' })
    vi.resetModules()
    const progress = await import('../src/progress.ts')
    if (sizes) progress.setSizes(sizes as Record<string, number>)
    return progress
  }

  it('knows the sizes that the page sends', async () => {
    const files = { 'assets/robot.glb': 300, 'enemy.png': 100 }
    const { getSizes } = await open(files)
    const sizes = structuredClone(getSizes())
    expect(sizes).toEqual(createList(Object.entries(files).map(([name, bytes]) => ({ name, bytes }))))

    const { createProgress, sizeOf } = await openWorker(sizes)
    expect(sizeOf(['https://games.example/one/assets/robot.glb', '/one/enemy.png'])).toBe(400)
    const seen: number[] = []
    // Loaders can report another form of a URL, also there.
    const { done } = createProgress(['/one/assets/robot.glb', '/one/enemy.png'], (share) => seen.push(share))
    done('https://games.example/one/assets/robot.glb')
    done('../enemy.png')
    expect(seen).toEqual([0, 0.75, 1])
  })

  it('counts files without them, as in dev', async () => {
    const { getSizes } = await open()
    expect(getSizes()).toEqual({})
    for (const sizes of [undefined, getSizes()]) {
      const { createProgress, sizeOf } = await openWorker(sizes)
      expect(sizeOf('enemy.png')).toBeUndefined()
      const seen: number[] = []
      createProgress(['a.glb', 'b.png'], (share) => seen.push(share)).done('a.glb')
      expect(seen).toEqual([0, 0.5])
    }
  })
})
