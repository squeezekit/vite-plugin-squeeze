import path from 'node:path'
import type { ModelOptions } from '@squeezekit/vite-plugin-squeeze-3d'
import type { AudioOptions } from '@squeezekit/vite-plugin-squeeze-audio'
import type { FontOptions } from '@squeezekit/vite-plugin-squeeze-fonts'
import { Messages } from '@squeezekit/core'
import type { Plugin, PluginOption, ResolvedConfig } from 'vite'
import { checkPages, printPages } from './pages.ts'
import {
  NAME,
  PART_NAMES,
  bytesIn,
  check,
  createParts,
  onlySprites,
  resolveParts,
  type ByteSize,
  type CommonOptions,
  type ResolvedParts,
} from './parts.ts'
import { weighPages, type PageWeight } from './weight.ts'
import { keepPublicModels, modelWarnings, supportWorkers, type Refusal } from './worker-parts.ts'

export interface WebBudgetOptions {
  /** Everything together. */
  page?: ByteSize
  /** JavaScript, without files that a script loads later with `import()`. */
  scripts?: ByteSize
  /** Stylesheets. */
  styles?: ByteSize
  /** Fonts for the characters of the page. */
  fonts?: ByteSize
  /** Images, without those with `loading="lazy"`. */
  images?: ByteSize
  /** Videos and sounds that start on their own. */
  media?: ByteSize
  /**
   * What happens when a page is over the budget: print a warning, or stop the build.
   * @default 'warn'
   */
  onExceed?: 'warn' | 'fail'
}

export interface WebOptions extends CommonOptions {
  /**
   * Options for `squeezeFonts()`. `false` leaves all fonts as they are.
   * @default { characters: 'split' }
   */
  fonts?: boolean | FontOptions
  /**
   * Options for `squeeze3D()`. `false` leaves glTF models, environment maps and Gaussian splats as
   * they are.
   * @default { mode: 'safe' }
   */
  models?: boolean | ModelOptions
  /**
   * Options for `squeezeAudio()`. `false` leaves sounds as they are. It needs ffmpeg, which you
   * install yourself.
   */
  audio?: boolean | AudioOptions
  /**
   * How much a new visitor may download when a page opens, such as `'1 MB'`, or limits for each
   * kind of file. Text counts as gzip, as most servers send it.
   */
  budget?: ByteSize | WebBudgetOptions
}

/** The names of all options. */
export const WEB_OPTIONS: readonly string[] = [...PART_NAMES, 'budget']

export type Limit = 'page' | 'scripts' | 'styles' | 'fonts' | 'images' | 'media'

const LIMITS: readonly Limit[] = ['page', 'scripts', 'styles', 'fonts', 'images', 'media']

export interface WebBudget {
  limits: [Limit, number][]
  onExceed: 'warn' | 'fail'
}

export interface ResolvedWeb extends ResolvedParts {
  budget: WebBudget | undefined
}

function resolveBudget(input: WebOptions['budget']): WebBudget | undefined {
  if (input === undefined) return undefined
  if (typeof input !== 'object') return { limits: [['page', bytesIn(input, '"budget"')!]], onExceed: 'warn' }
  check.object(input, '"budget"')
  check.keys(input, [...LIMITS, 'onExceed'], 'option in "budget"')
  const { onExceed = 'warn' } = input
  check.oneOf(onExceed, ['warn', 'fail'], '"onExceed" of "budget"')
  const limits = LIMITS.flatMap((name): [Limit, number][] => {
    const bytes = bytesIn(input[name], `"${name}" of "budget"`)
    return bytes === undefined ? [] : [[name, bytes]]
  })
  return { limits, onExceed }
}

export function resolveWeb(
  input: WebOptions = {},
  env: Record<string, string | undefined> = process.env,
): ResolvedWeb {
  check.object(input)
  check.keys(input, WEB_OPTIONS)
  const defaults = { fonts: { characters: 'split' }, models: { mode: 'safe' }, audio: {} } as const
  return {
    ...resolveParts(input, defaults, 'SQUEEZEKIT_WEB_', env),
    budget: resolveBudget(input.budget),
  }
}

/**
 * Makes a website smaller at build time: images, fonts, videos, sounds and glTF models. Your code
 * stays the same. In dev, it only creates the sound sprites that your code imports.
 *
 * @example
 * import { defineConfig } from 'vite'
 * import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'
 *
 * export default defineConfig({
 *   plugins: [squeezeWeb({ budget: '1 MB' })],
 * })
 */
export function squeezeWeb(options: WebOptions = {}): PluginOption[] {
  const resolved = resolveWeb(options)
  let config: ResolvedConfig
  if (resolved.disabled) {
    const sprites = onlySprites(resolved)
    const { plugin } = supportWorkers({
      name: `${NAME}:web-workers`,
      parts: { images: [], fonts: [], models: [], audio: [sprites], video: [] },
      models: false,
      config: () => config,
    })
    return [plugin, sprites]
  }
  const { budget, report } = resolved
  let pages: PageWeight[] | undefined
  /** Models in `public/` that a worker could not open. */
  let keptModels = new Map<string, Refusal[]>()

  const output: Plugin = {
    name: `${NAME}:web-output`,
    apply: 'build',
    enforce: 'post',
    configResolved(final) {
      config = final
      workers.clear()
    },
    async generateBundle(_, bundle) {
      const { consumer, build } = this.environment.config
      if (consumer === 'server' || !build.copyPublicDir) return
      keptModels = await keepPublicModels(config, bundle, workers.in(bundle))
    },
    writeBundle: {
      order: 'post',
      async handler({ dir }, bundle) {
        const { consumer, build } = this.environment.config
        if (consumer === 'server' || config.build.lib) return
        const texts = await modelWarnings(config.root, bundle, workers.in(bundle), keptModels, [
          ...this.getModuleIds(),
        ])
        const messages = new Messages(NAME, config.root, config.logger, report)
        for (const text of texts) messages.warn(text)
        const found = await weighPages(bundle, dir ?? path.resolve(config.root, build.outDir))
        // One build can write several bundles, and not all of them have pages.
        if (!pages || found.length > 0) pages = found
      },
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        if (!pages) return
        const problems = budget ? checkPages(budget, pages) : []
        const messages = new Messages(NAME, config.root, config.logger, report)
        printPages(messages, report, pages, budget && problems)
        pages = undefined
        if (problems.length === 0) return
        const message = `The website does not fit into its budget:\n${problems.map((problem) => `  ${problem}`).join('\n')}`
        if (budget!.onExceed === 'fail') throw new Error(`[${NAME}] ${message}`)
        messages.warn(message)
      },
    },
  }
  const parts = createParts(resolved)
  const { plugin, workers } = supportWorkers({
    name: `${NAME}:web-workers`,
    parts,
    models: resolved.models,
    config: () => config,
  })
  const { images, fonts, models, audio, video } = parts
  return [plugin, ...images, ...fonts, ...models, ...audio, ...video, output]
}
