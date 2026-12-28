import path from 'node:path'
import { OptionChecks, given, isOn, show } from '@squeezekit/core'
import { squeeze3D, type ModelOptions } from '@squeezekit/vite-plugin-squeeze-3d'
import { squeezeAudio, type AudioOptions } from '@squeezekit/vite-plugin-squeeze-audio'
import { squeezeSprites } from '@squeezekit/vite-plugin-squeeze-audio/tools'
import { squeezeFonts, type FontOptions } from '@squeezekit/vite-plugin-squeeze-fonts'
import { squeezeImages, type ImageOptions } from '@squeezekit/vite-plugin-squeeze-images'
import { squeezeVideo, type VideoOptions } from '@squeezekit/vite-plugin-squeeze-video'
import type { Plugin } from 'vite'

export const NAME = '@squeezekit/vite-plugin-squeeze'

export const check: OptionChecks = new OptionChecks(NAME)

/** Bytes, or text such as `'8 MB'` and `'500 kB'`. */
export type ByteSize = number | (string & {})

const UNITS: Record<string, number> = { b: 1, kb: 1e3, mb: 1e6, gb: 1e9 }

export function bytesIn(value: ByteSize | undefined, label: string): number | undefined {
  if (value === undefined) return undefined
  const [, amount, unit = 'b'] = /^\s*(\d+(?:\.\d+)?)\s*([kmg]?b)?\s*$/i.exec(String(value)) ?? []
  const bytes = Math.round(Number(amount) * UNITS[unit.toLowerCase()]!)
  if (bytes > 0) return bytes
  throw check.error(`${label} must be a size such as "8 MB" or a number of bytes, got ${show(value)}.`)
}

/** What `squeezeWeb()` and `squeezeGame()` have in common. */
export interface CommonOptions {
  /** Options for `squeezeImages()`. `false` leaves images in HTML, components and CSS as they are. */
  images?: boolean | ImageOptions
  /**
   * Options for `squeezeVideo()`. `false` leaves videos as they are. It needs ffmpeg, which you
   * install yourself.
   */
  video?: boolean | VideoOptions
  /**
   * Where finished files are kept. Each kind of file has its own folder in it.
   * @default 'node_modules/.cache/squeezekit'
   */
  cacheDir?: string
  /**
   * How many files are created at the same time.
   * @default half of the processor cores, at most 8
   */
  concurrency?: number
  /**
   * What to do when a file cannot be read: stop the build, or print a warning and keep the file.
   * @default 'fail'
   */
  onError?: 'fail' | 'warn'
  /**
   * What to print after a build.
   * @default 'summary'
   */
  report?: 'summary' | 'verbose' | false
}

/** The options of both functions, with those that have other defaults in each. */
export interface PartOptions extends CommonOptions {
  models?: boolean | ModelOptions
  audio?: boolean | AudioOptions
  fonts?: boolean | FontOptions
}

export interface ResolvedParts {
  images: ImageOptions | false
  fonts: FontOptions | false
  models: ModelOptions | false
  audio: AudioOptions | false
  video: VideoOptions | false
  cacheDir: string | undefined
  concurrency: number | undefined
  onError: 'fail' | 'warn'
  report: 'summary' | 'verbose' | false
  disabled: boolean
}

export const PART_NAMES: readonly string[] = [
  'images',
  'fonts',
  'models',
  'audio',
  'video',
  'cacheDir',
  'concurrency',
  'onError',
  'report',
]

/** The folder of a plugin in the cache. */
export const TOPICS = {
  images: 'image',
  fonts: 'font',
  models: '3d',
  audio: 'audio',
  video: 'video',
  textures: 'game',
}

/** Options of another plugin. It checks them itself. */
function child<T extends object>(value: boolean | T | undefined, label: string, defaults: T): T | false {
  if (value === false) return false
  if (value === undefined || value === true) return defaults
  check.object(value, label)
  return { ...defaults, ...given(value) }
}

/** `prefix` is the start of the environment variables. */
export function resolveParts(
  input: PartOptions,
  defaults: { fonts: FontOptions; models: ModelOptions; audio: AudioOptions },
  prefix: string,
  env: Record<string, string | undefined>,
): ResolvedParts {
  const { cacheDir, concurrency, onError = 'fail', report = 'summary' } = input
  check.oneOf(onError, ['fail', 'warn'], '"onError"')
  check.oneOf(report, ['summary', 'verbose', false], '"report"')
  if (concurrency !== undefined) check.positiveInteger(concurrency, '"concurrency"')
  if (cacheDir !== undefined && typeof cacheDir !== 'string') {
    throw check.error(`"cacheDir" must be a path, got ${show(cacheDir)}.`)
  }
  const envConcurrency = env[`${prefix}CONCURRENCY`]
  return {
    images: child<ImageOptions>(input.images, '"images"', {}),
    fonts: child<FontOptions>(input.fonts, '"fonts"', defaults.fonts),
    models: child<ModelOptions>(input.models, '"models"', defaults.models),
    audio: child<AudioOptions>(input.audio, '"audio"', defaults.audio),
    video: child<VideoOptions>(input.video, '"video"', {}),
    cacheDir: env[`${prefix}CACHE_DIR`] || cacheDir,
    concurrency: envConcurrency
      ? check.positiveInteger(Number(envConcurrency), `${prefix}CONCURRENCY`)
      : concurrency,
    onError,
    report,
    disabled: isOn(env[`${prefix}DISABLE`]),
  }
}

const sharedOptions = (
  { cacheDir, concurrency, onError, report }: ResolvedParts,
  topic: string,
): Record<string, unknown> =>
  given({ onError, report, cacheDir: cacheDir && path.join(cacheDir, topic), concurrency })

/** The code of a project does not work without `?sprite`, so this stays when sounds are turned off. */
export const onlySprites = (options: ResolvedParts): Plugin =>
  squeezeSprites(sharedOptions(options, TOPICS.audio))

/** The plugins of the other packages. */
export interface Parts {
  images: Plugin[]
  fonts: Plugin[]
  models: Plugin[]
  audio: Plugin[]
  video: Plugin[]
}

/** `extra` has settings that only some of them know. */
export function createParts(
  options: ResolvedParts,
  extra: { images?: ImageOptions; models?: ModelOptions } = {},
): Parts {
  const { images, fonts, models, audio, video } = options
  const shared = (topic: string): object => sharedOptions(options, topic)
  return {
    images: images ? squeezeImages({ ...shared(TOPICS.images), ...extra.images, ...images }) : [],
    fonts: fonts ? squeezeFonts({ ...shared(TOPICS.fonts), ...fonts }) : [],
    models: models ? squeeze3D({ ...shared(TOPICS.models), ...extra.models, ...models }) : [],
    audio: audio ? squeezeAudio({ ...shared(TOPICS.audio), ...audio }) : [onlySprites(options)],
    // One video already uses most of the processor, so the shared `concurrency` does not count.
    video: video
      ? squeezeVideo({ ...sharedOptions({ ...options, concurrency: undefined }, TOPICS.video), ...video })
      : [],
  }
}
