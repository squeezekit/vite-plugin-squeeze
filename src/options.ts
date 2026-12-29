import { given, show } from '@squeezekit/core'
import type { ModelOptions } from '@squeezekit/vite-plugin-squeeze-3d'
import type { AudioOptions } from '@squeezekit/vite-plugin-squeeze-audio'
import type { FontOptions } from '@squeezekit/vite-plugin-squeeze-fonts'
import type { AvifOptions, WebpOptions } from 'sharp'
import type { FilterPattern } from 'vite'
import {
  PART_NAMES,
  bytesIn,
  check,
  resolveParts,
  type ByteSize,
  type CommonOptions,
  type ResolvedParts,
} from './parts.ts'

export type EngineName = 'three' | 'babylon' | 'playcanvas' | 'pixi' | 'pixi3d'

/** A website that shows games, and has rules for them. */
export type Portal = 'crazygames' | 'poki'

export interface TextureOptions {
  /**
   * How textures with colors are stored. `'avif'` is smaller, takes longer to decode, and does not
   * work in PlayCanvas.
   * @default 'webp'
   */
  format?: 'webp' | 'avif'
  /**
   * The longest side that a texture may have, in pixels. Sprites and sprite sheets would show
   * another part of the image after that, so only use it when your textures are on 3D models.
   * @default false
   */
  maxSize?: number | false
  /**
   * Adds a file with `@1x` in its name for each texture in `public/` with `@2x`, such as
   * `hero@1x.png` for `hero@2x.png`, with half of the width and height. The same for sprite sheets.
   * It only helps when your game asks for these files, for example with
   * `Assets.load('hero@{1,2}x.png')` in PixiJS.
   * @default false
   */
  smallScreens?: boolean
  /**
   * Textures with numbers for a shader or for your code, such as masks and height maps. They
   * stay exactly the same. The plugin finds most of them itself, by their name and content.
   */
  data?: FilterPattern
  /** Settings of the encoders for textures with colors. */
  encode?: {
    /** Options of sharp for WebP. */
    webp?: WebpOptions
    /** Options of sharp for AVIF. */
    avif?: AvifOptions
  }
  /** Only change textures that match. */
  include?: FilterPattern
  /** Never change textures that match. */
  exclude?: FilterPattern
}

export interface BudgetOptions {
  /** Start with the rules of a portal. The other options here win over them. */
  portal?: Portal
  /** What players download before the game starts. */
  initial?: ByteSize
  /** All files together. */
  total?: ByteSize
  /** The number of files. */
  files?: number
  /** Memory on the graphics card when all textures and models are loaded. */
  memory?: ByteSize
  /**
   * Whether the game may load files from other servers.
   * @default true, or false with `portal: 'poki'`
   */
  otherServers?: boolean
  /**
   * What happens when the game is over the budget: print a warning, or stop the build.
   * @default 'warn'
   */
  onExceed?: 'warn' | 'fail'
}

export interface GameOptions extends CommonOptions {
  /**
   * The engine of the game.
   * @default the engines in your `package.json`
   */
  engine?: EngineName | EngineName[]
  /**
   * PNG and JPEG files that scripts load, for example with `Assets.load()`, `TextureLoader` or
   * `new Image()`. KTX2 files keep all of their pixels and get packed better. `false` leaves them all
   * as they are.
   */
  textures?: boolean | TextureOptions
  /**
   * Options for `squeeze3D()`. `false` leaves glTF models, environment maps and Gaussian splats as
   * they are.
   * @default { mode: 'small' }
   */
  models?: boolean | ModelOptions
  /**
   * Options for `squeezeAudio()`. `false` leaves sounds as they are. It needs ffmpeg, which you
   * install yourself.
   * @default { mono: 'effects' }
   */
  audio?: boolean | AudioOptions
  /**
   * Options for `squeezeFonts()`. `false` leaves all fonts as they are.
   * @default { characters: 'all' }
   */
  fonts?: boolean | FontOptions
  /**
   * The build goes into a mobile app, for example with Capacitor.
   * @default false
   */
  app?: boolean
  /**
   * Puts files into the build that engines load from other servers, such as decoders for Draco,
   * KTX2 and Basis. The game then works offline, and on portals that block other servers. Decoders
   * that no file of the project needs are left out. `'all'` adds them too, for games that load
   * such files from a server.
   * @default true
   */
  offline?: boolean | 'all'
  /**
   * The files that the game loads before it starts, such as `['level-1/**', 'ui/*.png']`. HTML, CSS
   * and the scripts of the first page are always a part of it.
   */
  initial?: string | string[]
  /** Limits for the size of the game: the rules of a portal, or your own. */
  budget?: Portal | BudgetOptions
}

export type EncodeFormat = 'webp' | 'avif'

export interface ResolvedTextures {
  format: EncodeFormat
  maxSize: number | false
  smallScreens: boolean
  data: FilterPattern
  encode: Record<EncodeFormat, Record<string, unknown>>
  /** Names of settings that the user chose. The quality control must not change them. */
  chosen: Record<EncodeFormat, string[]>
  include: FilterPattern
  exclude: FilterPattern
}

export interface Budget {
  portal: Portal | undefined
  initial: number | undefined
  total: number | undefined
  files: number | undefined
  memory: number | undefined
  otherServers: boolean
  onExceed: 'warn' | 'fail'
}

export interface ResolvedOptions extends ResolvedParts {
  engine: EngineName[] | undefined
  textures: ResolvedTextures | false
  app: boolean
  offline: boolean | 'all'
  initial: string[]
  budget: Budget | undefined
}

export const ENGINE_NAMES: readonly EngineName[] = ['three', 'babylon', 'playcanvas', 'pixi', 'pixi3d']
const TEXTURE_KEYS = ['format', 'maxSize', 'smallScreens', 'data', 'encode', 'include', 'exclude'] as const
const BUDGET_KEYS = ['portal', 'initial', 'total', 'files', 'memory', 'otherServers', 'onExceed'] as const
/** The names of all options. */
export const GAME_OPTIONS: readonly string[] = [
  'engine',
  'textures',
  'app',
  'offline',
  'initial',
  'budget',
  ...PART_NAMES,
]

export const DEFAULT_ENCODE: Record<EncodeFormat, Record<string, unknown>> = {
  webp: { quality: 80, effort: 5 },
  avif: { quality: 60, effort: 4 },
}

const MB = 1e6

/**
 * The rules of the portals, read on 2026-12-25.
 * https://docs.crazygames.com/requirements/technical/ and
 * https://developers.poki.com/guide/requirements-quality, which has no number for the size.
 */
export const PORTALS: Record<Portal, { title: string; rules: Partial<Budget> }> = {
  crazygames: { title: 'CrazyGames', rules: { initial: 50 * MB, total: 250 * MB, files: 1500 } },
  poki: { title: 'Poki', rules: { otherServers: false } },
}

export const optionError = (message: string): Error => check.error(message)

const isBoolean = (value: unknown, label: string): boolean => {
  if (typeof value === 'boolean') return value
  throw check.error(`${label} must be true or false, got ${show(value)}.`)
}

function resolveTextures(input: GameOptions['textures']): ResolvedTextures | false {
  if (input === false) return false
  const options: TextureOptions = input === undefined || input === true ? {} : input
  check.object(options, '"textures"')
  check.keys(options, TEXTURE_KEYS, 'option in "textures"')
  const { format = 'webp', maxSize = false, smallScreens = false, encode = {} } = options
  check.oneOf(format, ['webp', 'avif'], '"format" of "textures"')
  if (maxSize !== false) check.positiveInteger(maxSize, '"maxSize" of "textures"')
  check.object(encode, '"encode" of "textures"')
  check.keys(encode, Object.keys(DEFAULT_ENCODE), 'format in "encode"')
  const settingsFor = (name: EncodeFormat): Record<string, unknown> => {
    const own = encode[name] ?? {}
    check.object(own, `"encode" → "${name}"`)
    return { ...DEFAULT_ENCODE[name], ...own }
  }
  return {
    format,
    maxSize,
    smallScreens: isBoolean(smallScreens, '"smallScreens" of "textures"'),
    data: options.data ?? null,
    encode: { webp: settingsFor('webp'), avif: settingsFor('avif') },
    chosen: { webp: Object.keys(encode.webp ?? {}), avif: Object.keys(encode.avif ?? {}) },
    include: options.include ?? null,
    exclude: options.exclude ?? null,
  }
}

function resolveBudget(input: GameOptions['budget']): Budget | undefined {
  if (input === undefined) return undefined
  const options: BudgetOptions = typeof input === 'string' ? { portal: input } : input
  const portals = Object.keys(PORTALS)
  if (typeof input === 'string') check.oneOf(input, portals, '"budget"')
  check.object(options, '"budget"')
  check.keys(options, BUDGET_KEYS, 'option in "budget"')
  const { portal, files, otherServers, onExceed = 'warn' } = options
  if (portal !== undefined) check.oneOf(portal, portals, '"portal" of "budget"')
  if (files !== undefined) check.positiveInteger(files, '"files" of "budget"')
  if (otherServers !== undefined) isBoolean(otherServers, '"otherServers" of "budget"')
  check.oneOf(onExceed, ['warn', 'fail'], '"onExceed" of "budget"')
  const none = { initial: undefined, total: undefined, files: undefined, memory: undefined }
  const own = given({
    initial: bytesIn(options.initial, '"initial" of "budget"'),
    total: bytesIn(options.total, '"total" of "budget"'),
    memory: bytesIn(options.memory, '"memory" of "budget"'),
    files,
    otherServers,
  })
  return { ...none, otherServers: true, ...(portal ? PORTALS[portal].rules : {}), ...own, portal, onExceed }
}

export function resolveGame(
  input: GameOptions = {},
  env: Record<string, string | undefined> = process.env,
): ResolvedOptions {
  check.object(input)
  check.keys(input, GAME_OPTIONS)
  const engine = input.engine === undefined ? undefined : [input.engine].flat()
  for (const name of engine ?? []) check.oneOf(name, ENGINE_NAMES, '"engine"')
  const initial = input.initial === undefined ? [] : [input.initial].flat()
  for (const pattern of initial) {
    if (typeof pattern !== 'string' || pattern === '') {
      throw check.error(`"initial" must be a glob or a list of globs, got ${show(pattern)}.`)
    }
  }
  const offline = input.offline ?? true
  check.oneOf(offline, [true, false, 'all'], '"offline"')
  const defaults = {
    fonts: { characters: 'all' },
    models: { mode: 'small' },
    audio: { mono: 'effects' },
  } as const
  return {
    ...resolveParts(input, defaults, 'SQUEEZEKIT_GAME_', env),
    engine,
    textures: resolveTextures(input.textures),
    app: isBoolean(input.app ?? false, '"app"'),
    offline,
    initial,
    budget: resolveBudget(input.budget),
  }
}
