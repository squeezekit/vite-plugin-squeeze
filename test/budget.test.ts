import { describe, expect, it } from 'vite-plus/test'
import { checkBudget } from '../src/budget.ts'
import type { Measurements } from '../src/measure.ts'
import { resolveGame, type GameOptions } from '../src/options.ts'
import { ground, png } from './drawing.ts'
import { fixture, page } from './helpers.ts'

const measured = (values: Partial<Measurements>): Measurements => ({
  files: 10,
  total: 1e6,
  start: { least: 1e5, most: 1e6 },
  textures: [],
  models: [],
  sounds: [],
  unmatched: [],
  workers: [],
  ...values,
})
const check = (
  budget: NonNullable<GameOptions['budget']>,
  values: Partial<Measurements> = {},
  base = './',
  servers = [] as object[],
) => checkBudget(resolveGame({ budget }, {}).budget!, measured(values), servers as never, base)

describe('checkBudget', () => {
  it('knows when the start fits for sure, breaks the limit for sure, or needs "initial"', () => {
    expect(check({ initial: '2 MB' })).toEqual({ problems: [], notes: [] })
    expect(check({ initial: '50 kB' })).toEqual({
      problems: ['Players download 100.0 kB before the game starts, and the budget is 50.0 kB.'],
      notes: [],
    })
    const { problems, notes } = check({ initial: '500 kB' })
    expect(problems).toEqual([])
    expect(notes[0]).toContain(
      'it is between 100.0 kB and 1.00 MB. List the files that load first in "initial".',
    )
  })

  it('checks size, files and memory', () => {
    const models = [{ name: 'a.glb', memory: 3e6, details: '' }]
    expect(check({ total: '900 kB', files: 5, memory: '2 MB' }, { models }).problems).toEqual([
      'All files together have 1.00 MB, and the budget is 900.0 kB.',
      'The game has 10 files, and the budget is 5.',
      expect.stringMatching(/^Textures and models need 3\.00 MB, and the budget is 2\.00 MB\. KTX2/),
    ])
  })

  it('knows the rules of CrazyGames', () => {
    expect(check('crazygames')).toEqual({ problems: [], notes: [] })
    expect(check('crazygames', {}, '/').problems).toEqual([
      'CrazyGames needs relative paths. Set "base": "./" in your Vite config.',
    ])
    const large = { total: 40e6, start: { least: 30e6, most: 30e6 } }
    expect(check('crazygames', large)).toMatchObject({
      problems: [],
      notes: [
        expect.stringContaining('larger than 20.00 MB, so CrazyGames does not show the game on its mobile'),
      ],
    })
    const huge = { total: 260e6, files: 1501, start: { least: 60e6, most: 60e6 } }
    const { problems, notes } = check('crazygames', huge)
    expect(problems).toHaveLength(3)
    expect(notes).toEqual([])
  })

  it('knows the rules of Poki', () => {
    const own = { url: 'https://unpkg.com/a', users: ['main.js'], library: false }
    const library = { url: 'https://unpkg.com/b', users: ['b/index.js'], library: true }
    const { problems, notes } = check('poki', {}, '/', [own, library])
    expect(problems).toEqual(['main.js loads https://unpkg.com/a, and the budget allows no other servers.'])
    expect(notes[0]).toContain('https://unpkg.com/b (b/index.js)')
    expect(check('crazygames', {}, './', [own]).problems).toEqual([])
  })
})

describe('the start of a game', () => {
  const files = async () => ({
    'index.html': page('/main.js'),
    'main.js': `import './app.css'; import url from './level-1/a.png'; console.log(url); import('./later.js')`,
    'app.css': 'body { color: red }',
    'later.js': `import url from './level-2/b.png'; console.log(url, '${'x'.repeat(3000)}')`,
    'level-1/a.png': await png(200, 200, ground),
    'level-2/b.png': await png(210, 210, ground),
    'public/ui/button.png': await png(120, 120, ground),
  })

  it('has limits without "initial", and is exact with it', async () => {
    const unknown = await fixture(await files())
    await unknown.build()
    expect(unknown.messages.join('\n')).toMatch(
      /Start {12}between [\d.]+ k?B and [\d.]+ kB\. "initial" can say/,
    )

    const known = await fixture(await files(), { initial: ['level-1/**', 'ui/*.png', 'nothing/*'] })
    const { read, files: names } = await known.build()
    const first = names.filter((name) => /index\.html|index-|assets\/a-|button/.test(name))
    expect(first).toHaveLength(5)
    const sizes = await Promise.all(first.map(async (name) => (await read(name)).length))
    const kilobytes = sizes.reduce((sum, size) => sum + size, 0) / 1000
    const [, shown] = /Start {12}([\d.]+) kB/.exec(known.messages.join('\n'))!
    expect(Math.abs(Number(shown) - kilobytes)).toBeLessThan(0.6)
    expect(known.messages.join('\n')).toContain('"initial" contains "nothing/*", but no file matches it')
  })

  it('claims nothing that it cannot know without a page', async () => {
    const source = await files()
    const start = async (input: Record<string, string>, names?: string): Promise<string> => {
      const { build, messages } = await fixture(
        { ...source, 'other.js': `console.log('other')` },
        { report: 'summary' },
      )
      const output = names ? { entryFileNames: names } : {}
      await build({ build: { rolldownOptions: { input, output } } })
      return /Start {12}(.*?) /.exec(messages.join('\n'))![1]!
    }
    expect(await start({ main: 'main.js' })).toBe('between')
    // Each entry can be another page.
    expect(await start({ main: 'main.js', other: 'other.js' })).toBe('at')
    expect(await start({ start: 'main.js', page: 'other.js' }, '_app/immutable/entry/[name].[hash].js')).toBe(
      'between',
    )
  })

  it('warns, or stops the build', async () => {
    const warns = await fixture(await files(), { budget: { total: '5 kB' } })
    await warns.build()
    expect(warns.messages.join('\n')).toMatch(/does not fit into its budget:\n {2}All files together have/)
    const stops = await fixture(await files(), { budget: { total: '5 kB', onExceed: 'fail' }, report: false })
    await expect(stops.build()).rejects.toThrow('does not fit into its budget')
    const fits = await fixture(await files(), { budget: { total: '5 MB', onExceed: 'fail' } })
    await fits.build()
    expect(fits.messages.join('\n')).toMatch(/Budget {11}fits/)
  })
})
