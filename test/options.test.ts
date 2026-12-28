import { describe, expect, it } from 'vite-plus/test'
import { squeezeGame, type GameOptions } from '../src/index.ts'
import { resolveGame } from '../src/options.ts'

const resolve = (options: unknown, env = {}) => resolveGame(options as GameOptions, env)

describe('options', () => {
  it('has defaults for games', () => {
    expect(resolve({})).toMatchObject({
      engine: undefined,
      textures: { format: 'webp', maxSize: false, smallScreens: false },
      models: { mode: 'small' },
      audio: { mono: 'effects' },
      video: {},
      images: {},
      fonts: { characters: 'all' },
      app: false,
      offline: true,
      initial: [],
      budget: undefined,
      disabled: false,
    })
    expect(resolve({ textures: undefined, models: undefined })).toEqual(resolve({}))
    expect(
      resolve({ models: true, audio: true, video: true, fonts: true, images: true, textures: true }),
    ).toEqual(resolve({}))
  })

  it('turns parts off, and keeps defaults next to own options', () => {
    expect(resolve({ models: false, fonts: { languages: ['tr'] }, textures: { maxSize: 64 } })).toMatchObject(
      {
        models: false,
        fonts: { characters: 'all', languages: ['tr'] },
        textures: { format: 'webp', maxSize: 64 },
      },
    )
  })

  it('reads sizes and the rules of portals', () => {
    expect(resolve({ budget: 'crazygames' }).budget).toEqual({
      portal: 'crazygames',
      initial: 50e6,
      total: 250e6,
      files: 1500,
      memory: undefined,
      otherServers: true,
      onExceed: 'warn',
    })
    expect(resolve({ budget: 'poki' }).budget).toMatchObject({ initial: undefined, otherServers: false })
    expect(
      resolve({
        budget: { portal: 'crazygames', initial: '8 MB', total: 1234, memory: '1.5gb', onExceed: 'fail' },
      }).budget,
    ).toMatchObject({ initial: 8e6, total: 1234, files: 1500, memory: 1.5e9, onExceed: 'fail' })
    expect(resolve({ budget: { initial: '500 kB' } }).budget).toMatchObject({ initial: 5e5 })
  })

  it.each([
    [null, 'must be an object'],
    [{ texture: {} }, 'Did you mean "textures"?'],
    [{ engine: 'unity' }, '"engine" must be one of'],
    [{ textures: 'webp' }, '"textures" must be an object'],
    [{ textures: { format: 'ktx2' } }, '"format" of "textures" must be one of "webp", "avif"'],
    [{ textures: { maxSize: '1k' } }, '"maxSize" of "textures" must be a positive whole number'],
    [{ textures: { smallScreens: 1 } }, '"smallScreens" of "textures" must be true or false'],
    [{ textures: { encode: { png: {} } } }, 'Unknown format in "encode" "png"'],
    [{ textures: { quality: 1 } }, 'Unknown option in "textures" "quality"'],
    [{ models: 'full' }, '"models" must be an object'],
    [{ audio: 'opus' }, '"audio" must be an object'],
    [{ video: 'av1' }, '"video" must be an object'],
    [{ app: 'yes' }, '"app" must be true or false'],
    [{ offline: 1 }, '"offline" must be one of true, false, "all"'],
    [{ initial: [1] }, '"initial" must be a glob or a list of globs'],
    [{ budget: 'steam' }, '"budget" must be one of "crazygames", "poki"'],
    [{ budget: { initial: '8 megabytes' } }, '"initial" of "budget" must be a size such as "8 MB"'],
    [{ budget: { total: 0 } }, '"total" of "budget" must be a size'],
    [{ budget: { files: 1.5 } }, '"files" of "budget" must be a positive whole number'],
    [{ budget: { size: 1 } }, 'Unknown option in "budget" "size"'],
    [{ budget: { onExceed: 'stop' } }, '"onExceed" of "budget" must be one of "warn", "fail"'],
    [{ concurrency: 0 }, '"concurrency" must be a positive whole number'],
    [{ cacheDir: 1 }, '"cacheDir" must be a path'],
    [{ report: true }, '"report" must be one of'],
  ])('rejects %j', (options, message) => {
    expect(() => resolve(options)).toThrow(message)
  })

  it('lets the other plugins check their own options', () => {
    expect(() => squeezeGame({ models: { mode: 'best' as 'full' } })).toThrow(
      /squeeze-3d\] "mode" must be one of/,
    )
    expect(() => squeezeGame({ fonts: { characters: 'some' as 'all' } })).toThrow(/squeeze-fonts\]/)
  })

  it('reads the environment', () => {
    const env = {
      SQUEEZEKIT_GAME_CACHE_DIR: '/tmp/a',
      SQUEEZEKIT_GAME_CONCURRENCY: '3',
      SQUEEZEKIT_GAME_DISABLE: '1',
    }
    expect(resolve({ cacheDir: 'b' }, env)).toMatchObject({
      cacheDir: '/tmp/a',
      concurrency: 3,
      disabled: true,
    })
    expect(() => resolve({}, { SQUEEZEKIT_GAME_CONCURRENCY: 'x' })).toThrow('SQUEEZEKIT_GAME_CONCURRENCY')
  })
})
