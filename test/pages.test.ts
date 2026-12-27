import { describe, expect, it } from 'vite-plus/test'
import type { WebOptions } from '../src/index.ts'
import { squeezeWeb } from '../src/index.ts'
import { checkPages } from '../src/pages.ts'
import { resolveWeb } from '../src/web.ts'
import type { PageWeight } from '../src/weight.ts'
import { ground, png } from './drawing.ts'
import { fixture, page, type Files } from './helpers.ts'

const files: Files = {
  'index.html': page('/main.js', '<img src="/photo.png" alt=""><p class="box">Text</p>').replace(
    '</head>',
    '<link rel="stylesheet" href="/app.css"><script src="https://example.com/x.js"></script></head>',
  ),
  'about/index.html': '<!doctype html><title>About</title><p>Only text</p>',
  'app.css': '.box{background:url("./box.png")}.never{background:url("./never.png")}',
  'main.js': `import './side.js'\nif (location.hash) import('./later.js')`,
  'side.js': 'console.log("side")',
  'later.js': 'console.log("later")',
  'photo.png': await png(300, 200, ground),
  'box.png': await png(200, 200, ground),
  'never.png': await png(210, 200, ground),
}

describe('the budget of squeezeWeb', () => {
  const website = async (options: WebOptions, config = {}, extra: Files = {}) => {
    const { build, messages } = await fixture({ ...files, ...extra }, [], [squeezeWeb(options)])
    const run = build({
      build: { assetsInlineLimit: 0, rolldownOptions: { input: 'index.html' } },
      ...config,
    })
    return { run, text: () => messages.join('\n') }
  }
  const off = { fonts: false, video: false, audio: false, models: false } as const

  it.each(['/', './', '/sub/', 'https://cdn.example.com/x/'])(
    'measures pages with the base %s',
    async (base) => {
      const { run, text } = await website({ ...off, report: 'verbose' }, { base })
      await run
      const report = /vite-plugin-squeeze\] ([\s\S]*)/.exec(text())![1]!
      expect(report).toMatch(/^1 page, a new visitor downloads [\d.]+ kB\n/)
      expect(report).toMatch(/ index\.html  .*: HTML \d+ B, scripts \d+ B, styles \d+ B, images [\d.]+ k?B\n/)
      expect(report.match(/photo-[^/\n]*\.avif/g)).toHaveLength(1)
      expect(report.match(/box-[^/\n]*\.avif/g)).toHaveLength(1)
      expect(report).not.toMatch(/never|later/)
      expect(report).toContain('and 1 file from other servers, not counted: https://example.com/x.js')
      expect(report).not.toContain('Budget')
    },
  )

  it('lists what scripts import from other servers', async () => {
    const url = 'https://example.com/lib.js'
    const config = { build: { rolldownOptions: { external: [url] } } }
    const { run, text } = await website(off, config, { 'main.js': `import '${url}'` })
    await run
    expect(text()).toContain(`and 2 files from other servers, not counted: https://example.com/x.js, ${url}`)
  })

  it('warns about pages that are too large, and names the largest files', async () => {
    const { run, text } = await website({ ...off, images: false, budget: { page: '1 kB', scripts: '1 MB' } })
    await run
    expect(text()).toContain('Budget  1 problem')
    expect(text()).toMatch(
      /does not fit into its budget:\n  index\.html loads [\d.]+ kB, and the budget is 1\.0 kB\. Largest: assets\/\w+-[^ ]+\.png \([\d.]+ kB\), /,
    )
  })

  it('stops the build when that is wanted', async () => {
    const { run } = await website({ ...off, images: false, budget: { images: '1 kB', onExceed: 'fail' } })
    await expect(run).rejects.toThrow(/index\.html loads [\d.]+ kB of images, and the budget is 1\.0 kB/)
  })

  it('lists several pages, the largest one first', async () => {
    const config = { build: { rolldownOptions: { input: ['about/index.html', 'index.html'] } } }
    const { run, text } = await website({ ...off, budget: '900 B' }, config)
    await run
    expect(text()).toMatch(
      /2 pages, a new visitor downloads at most [\d.]+ kB\n  index\.html .*\n(?:    .*\n)?  about\/index\.html  \d+ B: HTML/,
    )
    expect(text()).not.toMatch(/about\/index\.html loads/)
  })

  it('says when everything fits, and prints nothing with "report": false', async () => {
    const loud = await website({ ...off, budget: '1 MB' })
    await loud.run
    expect(loud.text()).toContain('Budget  fits')
    const quiet = await website({ ...off, budget: '1 MB', report: false })
    await quiet.run
    expect(quiet.text()).not.toContain('vite-plugin-squeeze]')
  })

  it('does not promise that a page fits when scripts create it', async () => {
    const { run, text } = await website({ ...off, budget: '1 MB' }, {}, { 'index.html': page() })
    await run
    expect(text()).toContain('images that they show are not counted')
    expect(text()).toContain('Budget  fits, as far as the build knows')
  })

  it('measures the start of builds without HTML', async () => {
    const one = await website({ ...off, budget: '1 B' }, { build: { rolldownOptions: { input: 'main.js' } } })
    await one.run
    expect(one.text()).toMatch(/every page starts with \d+ B/)
    expect(one.text()).toMatch(/every page loads \d+ B, and the budget is 1 B/)
    const several = await website(
      { ...off, budget: '1 MB' },
      { build: { rolldownOptions: { input: ['main.js', 'side.js'] } } },
    )
    await several.run
    expect(several.text()).toContain('writes no HTML file, so nobody can compare its pages with the budget')
    expect(several.text()).not.toContain('Budget  fits')
  })

  it('compares each page with each limit', () => {
    const kinds = { html: 1, scripts: 5, styles: 0, fonts: 0, images: 0, media: 0, others: 0 }
    const weight = (name: string, total: number): PageWeight => ({
      name,
      total,
      kinds: { ...kinds, scripts: total - 1 },
      files: [{ name: 'a.js', kind: 'scripts', bytes: total - 1 }],
      elsewhere: [],
      empty: false,
    })
    const { budget } = resolveWeb({ budget: { page: 10, scripts: 100 } }, {})
    expect(checkPages(budget!, [weight('a.html', 200), weight('b.html', 50), weight('c.html', 10)])).toEqual([
      'a.html loads 200 B, and the budget is 10 B. Largest: a.js (199 B)',
      'a.html loads 199 B of scripts, and the budget is 100 B. Largest: a.js (199 B)',
      'b.html loads 50 B, and the budget is 10 B. Largest: a.js (49 B)',
    ])
  })

  it('reads every way to write a budget', () => {
    expect(resolveWeb({ budget: '1.5 MB' }, {}).budget).toEqual({
      limits: [['page', 1.5e6]],
      onExceed: 'warn',
    })
    expect(resolveWeb({ budget: { fonts: 9 } }, {}).budget?.limits).toEqual([['fonts', 9]])
    expect(resolveWeb({}, {}).budget).toBeUndefined()
    for (const [budget, message] of [
      ['big', '"budget" must be a size'],
      [{ image: 5 }, 'images'],
      [{ images: '5 parsecs' }, '"images" of "budget" must be a size'],
      [{ onExceed: 'stop' }, '"onExceed" of "budget"'],
      [null, '"budget"'],
    ] as const) {
      expect(() => resolveWeb({ budget: budget as never }, {})).toThrow(message)
    }
  })
})
