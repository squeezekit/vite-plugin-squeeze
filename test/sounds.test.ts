import { describe, expect, it } from 'vite-plus/test'
import { squeezeGame, squeezeWeb, type GameOptions } from '../src/index.ts'
import { fixture, page } from './helpers.ts'
import { wav } from './media.ts'

const files = {
  'index.html': page('/main.js', '<audio src="/song.wav"></audio>'),
  'main.js': `import jump from './jump.wav'\nnew Audio('/loose.wav')\nconsole.log(jump)`,
  'song.wav': wav(8),
  'jump.wav': wav(1),
  'public/loose.wav': wav(2),
}

describe('sounds', () => {
  it('get smaller, effects become mono, and the report knows their memory', async () => {
    const { build, messages } = await fixture(files)
    const { files: names, read } = await build()
    const sounds = names.filter((name) => /\.(?:wav|m4a|webm)$/.test(name))
    expect(sounds.map((name) => name.replace(/-[\w-]{8}\./, '.')).toSorted()).toEqual([
      'assets/jump.m4a',
      'assets/song.m4a',
      'assets/song.webm',
      'loose.wav',
    ])
    expect((await read(/jump/)).length).toBeLessThan(files['jump.wav'].length / 8)
    const output = messages.join('\n')
    expect(output).toMatch(/squeeze-audio\] 2 sounds, /)
    expect(output).toContain('1 sound in public/')
    // 8 seconds and 2 seconds in stereo, and 1 second in mono. Two formats of a song count once.
    expect(output).toMatch(/Sound memory {5}4\.0\d MB when Web Audio decodes all of them: 3 sounds/)
    expect(output).toMatch(/ {4}song\.wav {2}3\.0\d MB, 8\.0 seconds, stereo/)
    expect(output).toMatch(/ {4}jump\.wav {2}19\d\.\d kB, 1\.0 seconds, mono/)
  })

  it('stay as they are when they are turned off', async () => {
    const { build, messages } = await fixture(files, { audio: false })
    const { read } = await build()
    expect((await read(/jump/)).equals(files['jump.wav'])).toBe(true)
    expect(messages.join('\n')).not.toContain('squeeze-audio')
    expect(messages.join('\n')).toContain('Sound memory')
  })
})

describe('sound sprites', () => {
  const sprite = {
    'main.js': `import effects from './effects?sprite'\nconsole.log(effects.spritemap)`,
    'effects/a.wav': wav(1),
    'effects/ui/b.wav': wav(2),
  }

  it('count in the report, also as WebM files', async () => {
    for (const format of ['aac', 'opus'] as const) {
      const { build, messages } = await fixture(sprite, { audio: { formats: [format] } })
      const { files: names } = await build()
      expect(names.filter((name) => /effects-[\w-]+\.(?:webm|m4a)$/.test(name))).toHaveLength(1)
      expect(messages.join('\n')).toMatch(/Sound memory .*: 1 sound\n/)
    }
  })

  it('work when sounds or everything else is turned off', async () => {
    const run = async (options: GameOptions): Promise<string> =>
      (await (await fixture(sprite, options)).build()).scripts()
    const places = /\[`ui\/b`,\d+,\d+/
    expect(await run({})).toMatch(places)
    expect(await run({ audio: false })).toMatch(places)
    for (const [name, plugin] of [
      ['GAME', squeezeGame()],
      ['WEB', squeezeWeb()],
    ] as const) {
      expect(plugin).not.toHaveLength(0)
      process.env[`SQUEEZEKIT_${name}_DISABLE`] = '1'
      try {
        const { build } = await fixture(sprite, [], [name === 'GAME' ? squeezeGame() : squeezeWeb()])
        expect(await (await build()).scripts()).toMatch(places)
      } finally {
        delete process.env[`SQUEEZEKIT_${name}_DISABLE`]
      }
    }
  })
})
