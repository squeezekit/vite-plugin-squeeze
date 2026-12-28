import { readFile } from 'node:fs/promises'
import path from 'node:path'
import {
  Cache,
  defaultCacheDir,
  fail,
  isInlined,
  originOf,
  resolveReplaced,
  transformReplaced,
  type AssetReplacer,
} from '@squeezekit/core'
import type { Plugin, PluginOption, ResolvedConfig, Rolldown } from 'vite'
import { checkBudget } from './budget.ts'
import { ENGINES, describeEngine, detectEngines, importedEngines, type Engine } from './engines.ts'
import { measureBuild, outputFiles } from './measure.ts'
import { MAY_LOAD, createOffline, type Offline } from './offline.ts'
import { decodersFor, neededDecoders, type Decoder } from './needs.ts'
import { optionError, resolveGame, type GameOptions } from './options.ts'
import { NAME, TOPICS, createParts } from './parts.ts'
import { publicTextures } from './public.ts'
import { Report, type Summary } from './report.ts'
import { addToPages, changedFiles, createList, loadableFiles, needsSizes, type SizedFile } from './sizes.ts'
import { createSmallFiles } from './small.ts'
import { createTextures, type Textures } from './textures.ts'

const TEXTURE = /\.(?:png|jpe?g|webp|avif)$/i
const TEXTURE_ID = /\.(?:png|jpe?g|webp|avif)(?:$|\?)/i
/** Pages and stylesheets belong to `squeezeImages()`. */
const NOT_A_SCRIPT = /\.(?:html?|css|scss|sass|less|styl|stylus|pcss|postcss|sss)(?:$|\?)|[?&]type=style\b/

/** The decoders that the originals of all files in the output need. */
async function decodersInUse(bundle: Rolldown.OutputBundle, root: string): Promise<Set<Decoder>> {
  const originals = Object.values(bundle)
    .flatMap((file) => (file.type === 'asset' ? file.originalFileNames : []))
    .map((name) => path.resolve(root, name))
  return new Set((await Promise.all(originals.map((file) => decodersFor(originOf(file) ?? file)))).flat())
}

/**
 * Makes a web game smaller at build time: textures that scripts load, glTF models, sounds,
 * videos, images and fonts. It also puts the decoders of your engine into the build, and tells you what the
 * game costs. Nothing changes in dev.
 *
 * @example
 * import { defineConfig } from 'vite'
 * import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'
 *
 * export default defineConfig({
 *   plugins: [squeezeGame({ budget: 'crazygames' })],
 * })
 */
export function squeezeGame(options: GameOptions = {}): PluginOption[] {
  const resolved = resolveGame(options)
  if (resolved.disabled) return []

  let config: ResolvedConfig
  let report: Report
  let engines: Engine[]
  let textures: Textures | undefined
  let offline: Offline
  let result: Omit<Summary, 'budget' | 'verdict'> | undefined
  /** The files for small screens, with the names of the large ones. */
  const small = new Map<string, string>()

  const isServer = (hook: Rolldown.PluginContext): boolean => hook.environment.config.consumer === 'server'

  const start = (): void => {
    const { root } = config
    report = new Report(root, config.logger, resolved.report)
    let needed: Promise<Set<Decoder>> | undefined
    offline = createOffline({
      root,
      mode: resolved.offline,
      needed: () =>
        (needed ??= neededDecoders(
          [root, config.publicDir || root],
          [path.resolve(root, config.build.outDir)],
        )),
    })
    if (!resolved.textures) return
    const dir = resolved.cacheDir ? path.resolve(root, resolved.cacheDir) : undefined
    const own = dir ? path.join(dir, TOPICS.textures) : defaultCacheDir(config, TOPICS.textures)
    const images = resolved.images ? resolved.images.cacheDir : undefined
    const chosen = process.env['SQUEEZEKIT_IMAGE_CACHE_DIR'] || images
    textures = createTextures({
      config,
      cache: new Cache({ dir: own, concurrency: resolved.concurrency }),
      options: resolved.textures,
      report,
      onError: resolved.onError,
      foreign: [
        ...(chosen ? [path.resolve(root, chosen)] : []),
        dir ? path.join(dir, TOPICS.images) : defaultCacheDir(config, TOPICS.images),
      ],
    })
  }

  const replacer = (hook: Rolldown.PluginContext): AssetReplacer => ({
    pattern: TEXTURE,
    config,
    inlines: (file) => isInlined(config, file),
    replace: async (file) => {
      const texture = await textures?.squeeze(file)
      if (texture) hook.addWatchFile(file)
      return texture
    },
    fail: (error, id, line) => fail(report, resolved.onError, error, id, line),
  })

  const main: Plugin = {
    name: `${NAME}:game`,
    apply: 'build',
    enforce: 'pre',
    configResolved(final) {
      config = final
      engines = resolved.engine?.map((name) => ENGINES[name]) ?? detectEngines(final.root)
      const blind = engines.find(({ avif }) => !avif)
      if (blind && resolved.textures && resolved.textures.format === 'avif') {
        throw optionError(`${blind.title} cannot load AVIF textures. Set "format" of "textures" to "webp".`)
      }
      start()
    },
    buildStart() {
      // In watch mode, files can change between two builds.
      if (this.meta.watchMode && !isServer(this)) start()
    },
    resolveId: {
      filter: { id: TEXTURE_ID },
      handler(id, importer, hookOptions) {
        if (!textures || !importer || NOT_A_SCRIPT.test(importer)) return undefined
        return resolveReplaced(this, [id, importer, hookOptions], replacer(this))
      },
    },
    transform: {
      filter: {
        id: { exclude: /[?&](?:raw|url)\b/ },
        code: /new\s+URL[\s\S]*\.(?:png|jpe?g|webp|avif)\b/i,
      },
      handler(code, id) {
        return textures ? transformReplaced(this, code, id, replacer(this)) : undefined
      },
    },
  }

  const local: Plugin = {
    name: `${NAME}:game-offline`,
    apply: 'build',
    transform: {
      filter: { id: { exclude: /[?&](?:raw|url)\b|\.(?:css|html|json)$/ }, code: MAY_LOAD },
      handler(code, id) {
        if (isServer(this)) return undefined
        return offline.transform(this, code, id, this.environment.config.build.assetsDir)
      },
    },
  }

  const output: Plugin = {
    name: `${NAME}:game-output`,
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      if (!textures || isServer(this) || !this.environment.config.build.copyPublicDir) return
      const files = await publicTextures(config, bundle, TEXTURE)
      await Promise.all(
        files.map(async ({ file, name }) => {
          const texture = await replacer(this).replace(file)
          // Browsers look at the content of an image and not at its name.
          if (texture) this.emitFile({ type: 'asset', fileName: name, source: await readFile(texture) })
        }),
      )
      if (!resolved.textures || !resolved.textures.smallScreens) return
      const request = { config, bundle, pattern: TEXTURE, images: files, textures }
      const { files: added, missing } = await createSmallFiles(request)
      small.clear()
      for (const { name, large, source } of added) {
        this.emitFile({ type: 'asset', fileName: name, source })
        small.set(name, large)
      }
      const bytes = added.reduce((sum, { source }) => sum + Buffer.byteLength(source), 0)
      report.smallScreens({ files: added.length, bytes, missing })
    },
    writeBundle: {
      order: 'post',
      async handler({ dir }, bundle) {
        if (isServer(this) || config.build.lib) return
        const imported = importedEngines(this.getModuleIds())
        const used = imported.length > 0 ? imported : engines
        const { root } = config
        const { build } = this.environment.config
        const leftOut = offline.leftOut(bundle)
        for (const decoder of await decodersInUse(bundle, root)) {
          // The search only looks into the project, and not into packages.
          if (!leftOut.includes(decoder)) continue
          report.warn(`A file in a package needs the ${decoder} decoder. Set "offline" to "all" to add it.`)
        }
        result = {
          engines: used.map((engine) => describeEngine(engine, root)),
          measurements: await measureBuild({
            config,
            bundle,
            dir: dir ?? path.resolve(root, build.outDir),
            copiesPublic: build.copyPublicDir,
            initial: resolved.initial,
            small,
            mipmaps: used.length === 0 || used.some(({ mipmaps }) => mipmaps),
            facts: (file) => textures?.facts(file),
          }),
          servers: offline.remaining(bundle),
          leftOut,
        }
      },
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler() {
        if (!result) return
        const { budget } = resolved
        const { measurements, servers } = result
        const verdict = budget && checkBudget(budget, measurements, servers, config.base)
        report.print({ ...result, budget, verdict })
        result = undefined
        offline.clear()
        if (!budget || !verdict || verdict.problems.length === 0) return
        const message = `The game does not fit into its budget:\n${verdict.problems.map((problem) => `  ${problem}`).join('\n')}`
        if (budget.onExceed === 'fail') throw new Error(`[${NAME}] ${message}`)
        report.warn(message)
      },
    },
  }

  let sized: SizedFile[] = []
  /** The sizes are only final when all other plugins are done. */
  const sizes: Plugin = {
    name: `${NAME}:game-sizes`,
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      async handler(_, bundle) {
        sized = []
        if (isServer(this) || config.build.lib || !needsSizes(bundle)) return
        const copiesPublic = this.environment.config.build.copyPublicDir
        const files = await outputFiles({ config, bundle, copiesPublic })
        const known = loadableFiles(bundle, files)
        const list = createList(known)
        const pages = addToPages(bundle, list)
        report.sizes({ files: known.length, bytes: JSON.stringify(list).length, pages })
        // An output for old browsers has no pages, and not all files.
        if (pages.length > 0) sized = known
      },
    },
    writeBundle: {
      order: 'post',
      async handler({ dir }) {
        if (sized.length === 0) return
        const changed = await changedFiles(dir ?? path.resolve(config.root, config.build.outDir), sized)
        if (changed.length === 0) return
        const names = changed.length > 3 ? [...changed.slice(0, 3), 'others'] : changed
        report.warn(
          `Another plugin changed ${names.join(', ')} after the progress bar got the sizes, so it is less exact. ` +
            'Put squeezeGame() after that plugin.',
        )
      },
    },
  }

  const { app, engine } = resolved
  const parts = createParts(resolved, {
    images: { app },
    // PixiJS alone cannot load models.
    ...(engine && { models: { engine: engine.filter((name) => name !== 'pixi') } }),
  })
  return [main, local, ...parts, output, sizes]
}
