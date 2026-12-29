import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import {
  Cache,
  defaultCacheDir,
  fail,
  isInlined,
  originOf,
  publicFiles,
  resolveReplaced,
  transformReplaced,
  type AssetReplacer,
} from '@squeezekit/core'
import type { Plugin, PluginOption, ResolvedConfig, Rolldown } from 'vite'
import { atlasHelperForWorkers, atlasPlugin, createAtlases, type Atlases } from './atlas.ts'
import { checkBudget } from './budget.ts'
import { ENGINES, describeEngine, detectEngines, importedEngines, type Engine } from './engines.ts'
import { measureBuild, outputFiles } from './measure.ts'
import { MAY_LOAD, createOffline, leftOutDecoders, otherServers, scriptsIn, type Offline } from './offline.ts'
import { KTX2 } from './ktx2.ts'
import { FONT_FILE } from './letters.ts'
import { decodersFor, neededDecoders, type Decoder } from './needs.ts'
import { createTextFonts, msdfPlugin, type TextFonts } from './msdf.ts'
import { optionError, resolveGame, type GameOptions } from './options.ts'
import { NAME, TOPICS, createParts, onlySprites } from './parts.ts'
import { publicTextures } from './public.ts'
import { Report, type Summary } from './report.ts'
import {
  addToPages,
  changedFiles,
  createList,
  loadableFiles,
  needsSizes,
  workersThatAsk,
  type SizedFile,
} from './sizes.ts'
import { createSmallFiles } from './small.ts'
import { createTextures, type Textures } from './textures.ts'
import { keepPublicModels, modelWarnings, supportWorkers, type Refusal } from './worker-parts.ts'
import { inWorker, type Workers } from './workers.ts'

/** Images, which can become smaller and get another format. */
const IMAGE = /\.(?:png|jpe?g|webp|avif)$/i
/** Everything that scripts load as a texture. */
const TEXTURE = /\.(?:png|jpe?g|webp|avif|ktx2)$/i
const TEXTURE_ID = /\.(?:png|jpe?g|webp|avif|ktx2)(?:$|\?)/i
/** Pages and stylesheets belong to `squeezeImages()`. */
const NOT_A_SCRIPT = /\.(?:html?|css|scss|sass|less|styl|stylus|pcss|postcss|sss)(?:$|\?)|[?&]type=style\b/

/** PlayCanvas can only draw letters from square places. */
const needsSquares = (engines: readonly Engine[]): boolean => engines.includes(ENGINES.playcanvas)

/** The decoders that the originals of all files in the output need. */
async function decodersInUse(
  bundle: Rolldown.OutputBundle,
  root: string,
  workers: Workers,
): Promise<Set<Decoder>> {
  const originals = Object.values(bundle)
    .flatMap((file) => (file.type === 'asset' ? workers.originalsOf(file) : []))
    .map((name) => path.resolve(root, name))
  return new Set((await Promise.all(originals.map((file) => decodersFor(originOf(file) ?? file)))).flat())
}

/** The pages of atlases for small screens, with the names of the large ones in the output. */
function smallPages(
  bundle: Rolldown.OutputBundle,
  root: string,
  small: ReadonlyMap<string, string>,
  workers: Workers,
): [name: string, large: string][] {
  if (small.size === 0) return []
  const names = new Map(
    Object.values(bundle).flatMap((file) =>
      file.type === 'asset'
        ? workers.originalsOf(file).map((name) => [path.resolve(root, name), file.fileName] as const)
        : [],
    ),
  )
  return [...small].flatMap(([file, large]): [string, string][] => {
    const [name, of] = [names.get(file), names.get(large)]
    return name && of && name !== of ? [[name, of]] : []
  })
}

/**
 * Makes a web game smaller at build time: textures that scripts load, glTF models, sounds,
 * videos, images and fonts. It also puts the decoders of your engine into the build, and tells you what the
 * game costs. In dev, it only creates the atlases and sound sprites that your code imports.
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

  let atlases: Atlases
  let textFonts: TextFonts
  let config: ResolvedConfig
  let report: Report
  let engines: Engine[]
  let textures: Textures | undefined
  let offline: Offline
  let result: Omit<Summary, 'budget' | 'verdict'> | undefined
  /** The files for small screens, with the names of the large ones. */
  const small = new Map<string, string>()
  /** Models in `public/` that a worker could not open. */
  let keptModels = new Map<string, Refusal[]>()

  const isServer = (hook: Rolldown.PluginContext): boolean => hook.environment.config.consumer === 'server'

  /** The cache of textures, and the folder that contains the caches of all parts. */
  const openCache = (): { cache: Cache; dir: string | undefined } => {
    const dir = resolved.cacheDir ? path.resolve(config.root, resolved.cacheDir) : undefined
    const own = dir ? path.join(dir, TOPICS.textures) : defaultCacheDir(config, TOPICS.textures)
    return { cache: new Cache({ dir: own, concurrency: resolved.concurrency }), dir }
  }

  const chosenEngines = (): Engine[] =>
    resolved.engine?.map((name) => ENGINES[name]) ?? detectEngines(config.root)

  const atlas = atlasPlugin(
    `${NAME}:game-atlas`,
    () => atlases,
    (final) => {
      // In a build, textures and atlases start together.
      if (final.command === 'build' && !resolved.disabled) return
      config = final
      const tools = {
        config,
        cache: openCache().cache,
        options: resolved.textures,
        textures: undefined,
        dev: final.command === 'serve',
        report: new Report(config.root, config.logger, false),
        onError: resolved.onError,
      }
      atlases = createAtlases(tools)
      textFonts = createTextFonts({ ...tools, square: needsSquares(chosenEngines()) })
    },
  )
  const letters = msdfPlugin(`${NAME}:game-msdf`, () => textFonts)
  // The code of the game does not work without its atlases and letters.
  if (resolved.disabled) {
    const sprites = onlySprites(resolved)
    const { plugin } = supportWorkers({
      name: `${NAME}:game-workers`,
      parts: { images: [], fonts: [], models: [], audio: [sprites], video: [] },
      models: false,
      config: () => config,
      create: () => ({
        plugins: [atlasHelperForWorkers(`${NAME}:game-atlas-helper`), ...inWorker([atlas, letters])],
      }),
    })
    return [plugin, atlas, letters, sprites]
  }

  let needed: () => Promise<Set<Decoder>>

  const start = (): void => {
    const { root } = config
    report = new Report(root, config.logger, resolved.report)
    let found: Promise<Set<Decoder>> | undefined
    needed = () =>
      (found ??= neededDecoders([root, config.publicDir || root], [path.resolve(root, config.build.outDir)]))
    offline = createOffline({ root, mode: resolved.offline, needed })
    const { cache, dir } = openCache()
    const images = resolved.images ? resolved.images.cacheDir : undefined
    const chosen = process.env['SQUEEZEKIT_IMAGE_CACHE_DIR'] || images
    const { onError } = resolved
    if (resolved.textures) {
      textures = createTextures({
        config,
        cache,
        options: resolved.textures,
        report,
        onError,
        foreign: [
          ...(chosen ? [path.resolve(root, chosen)] : []),
          dir ? path.join(dir, TOPICS.images) : defaultCacheDir(config, TOPICS.images),
        ],
        ktx2: engines.flatMap((engine) => engine.ktx2),
      })
    }
    const tools = { config, cache, options: resolved.textures, textures, dev: false, report, onError }
    atlases = createAtlases(tools)
    textFonts = createTextFonts({ ...tools, square: needsSquares(engines) })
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
      engines = chosenEngines()
      const blind = engines.find(({ avif }) => !avif)
      if (blind && resolved.textures && resolved.textures.format === 'avif') {
        throw optionError(`${blind.title} cannot load AVIF textures. Set "format" of "textures" to "webp".`)
      }
      workers.clear()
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
        code: /new\s+URL[\s\S]*\.(?:png|jpe?g|webp|avif|ktx2)\b/i,
      },
      handler(code, id) {
        return textures ? transformReplaced(this, code, id, replacer(this)) : undefined
      },
    },
  }

  const loadLocally = (from: () => Offline): Plugin => ({
    name: `${NAME}:game-offline`,
    apply: 'build',
    transform: {
      filter: { id: { exclude: /[?&](?:raw|url)\b|\.(?:css|html|json)$/ }, code: MAY_LOAD },
      handler(code, id) {
        if (isServer(this)) return undefined
        return from().transform(this, code, id, this.environment.config.build.assetsDir)
      },
    },
  })
  const local = loadLocally(() => offline)

  /**
   * With `vite build --watch`, a worker is only built again when it changes, but the report starts from
   * the beginning. So it asks for the textures of all workers again. In other builds, they are ready.
   */
  const askAgain = async (bundle: Rolldown.OutputBundle): Promise<void> => {
    const files = workers.in(bundle).flatMap(({ originals }) => [...originals.values()].flat())
    await Promise.all(
      files
        .filter((file) => TEXTURE.test(file))
        .map(async (file) => {
          const request = textFonts.requestOf(file)
          if (request) return void (await textFonts.load(request))
          const original = originOf(file) ?? file
          // Another `squeezeGame()` in the same config has drawn these letters.
          if (FONT_FILE.test(original)) return
          const entry = await stat(original).catch(() => undefined)
          await (entry?.isDirectory() ? atlases.load(original) : textures?.squeeze(original))
        }),
    )
  }

  const output: Plugin = {
    name: `${NAME}:game-output`,
    apply: 'build',
    enforce: 'post',
    async generateBundle(_, bundle) {
      if (isServer(this)) return
      const { copyPublicDir } = this.environment.config.build
      if (copyPublicDir) keptModels = await keepPublicModels(config, bundle, workers.in(bundle))
      await askAgain(bundle)
      if (!textures) return
      small.clear()
      for (const [name, large] of smallPages(bundle, config.root, atlases.small, workers))
        small.set(name, large)
      if (!copyPublicDir) return
      const files = await publicTextures(config, bundle, IMAGE)
      // Nothing changes for whoever reads a KTX2 file, so a page or a model can use it too.
      const packed = await publicFiles(config, KTX2)
      await Promise.all(
        [...files, ...packed].map(async ({ file, name }) => {
          const texture = await replacer(this).replace(file)
          // Browsers look at the content of an image and not at its name.
          if (texture) this.emitFile({ type: 'asset', fileName: name, source: await readFile(texture) })
        }),
      )
      if (!resolved.textures || !resolved.textures.smallScreens) return
      const request = { config, bundle, pattern: IMAGE, images: files, textures }
      const { files: added, missing } = await createSmallFiles(request)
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
        const { root } = config
        const modules = [...this.getModuleIds()]
        const inWorkers = workers.in(bundle)
        const imported = new Set([
          ...importedEngines(modules),
          ...inWorkers.flatMap((facts) => facts.engines),
        ])
        const used = imported.size > 0 ? Object.values(ENGINES).filter((one) => imported.has(one)) : engines
        const { build } = this.environment.config
        const scripts = scriptsIn(bundle, (name) => workers.scriptOf(name) !== undefined)
        const builds = [offline, ...inWorkers.flatMap((facts) => facts.offline ?? [])]
        const leftOut = leftOutDecoders(scripts, builds)
        for (const text of await modelWarnings(root, bundle, inWorkers, keptModels, modules))
          report.warn(text)
        for (const decoder of await decodersInUse(bundle, root, workers)) {
          // The search only looks into the project, and not into packages.
          if (!leftOut.includes(decoder)) continue
          report.warn(`A file in a package needs the ${decoder} decoder. Set "offline" to "all" to add it.`)
        }
        result = {
          engines: used.map((engine) => describeEngine(engine, root)),
          measurements: await measureBuild({
            config,
            bundle,
            workers,
            dir: dir ?? path.resolve(root, build.outDir),
            copiesPublic: build.copyPublicDir,
            initial: resolved.initial,
            small,
            mipmaps: used.length === 0 || used.some(({ mipmaps }) => mipmaps),
            facts: (file) => textures?.facts(file) ?? atlases.facts(file) ?? textFonts.facts(file),
          }),
          servers: otherServers(root, bundle, scripts, builds),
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
        if (isServer(this) || config.build.lib) return
        if (!needsSizes(bundle)) {
          for (const worker of workersThatAsk(bundle, workers)) {
            report.warn(
              `${report.relative(worker)} uses "${NAME}/progress", but only the page knows the sizes. Send the result of ` +
                'getSizes() to the worker, and call setSizes() there.',
            )
          }
          return
        }
        const copiesPublic = this.environment.config.build.copyPublicDir
        const files = await outputFiles({ config, bundle, workers, copiesPublic })
        const known = loadableFiles(bundle, files, workers)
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
  // PixiJS alone cannot load models.
  const modelDefaults = engine && { engine: engine.filter((name) => name !== 'pixi') }
  const parts = createParts(resolved, { images: { app }, ...(modelDefaults && { models: modelDefaults }) })
  const { plugin, workers } = supportWorkers({
    name: `${NAME}:game-workers`,
    parts,
    models: resolved.models && { ...modelDefaults, ...resolved.models },
    config: () => config,
    create(worker) {
      let own: Offline | undefined
      const offlineThere = (): Offline =>
        (own ??= createOffline({
          root: config.root,
          // An inlined worker cannot load files of the build.
          mode: worker().isHomeless ? false : resolved.offline,
          needed,
        }))
      return {
        plugins: [
          atlasHelperForWorkers(`${NAME}:game-atlas-helper`),
          ...inWorker([atlas, letters, main]),
          loadLocally(offlineThere),
        ],
        offline: offlineThere,
      }
    },
  })
  const { images, fonts, models, audio, video } = parts
  return [
    plugin,
    atlas,
    letters,
    main,
    local,
    ...images,
    ...fonts,
    ...models,
    ...audio,
    ...video,
    output,
    sizes,
  ]
}
