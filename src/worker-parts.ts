import { statSync } from 'node:fs'
import path from 'node:path'
import { importPath, isInlined, originOf, publicFiles, textOf, transformReplaced } from '@squeezekit/core'
import type { ModelOptions } from '@squeezekit/vite-plugin-squeeze-3d'
import type { Plugin, PluginOption, ResolvedConfig, Rolldown } from 'vite'
import { ENGINES, detectEngines, enginesWithLoader, importedEngines, type Engine } from './engines.ts'
import { FONT_FILE } from './letters.ts'
import { decodersFor, decodersIn, type Decoder } from './needs.ts'
import type { Offline } from './offline.ts'
import type { EngineName } from './options.ts'
import type { Parts } from './parts.ts'
import { Workers, factsOf, inWorker, workersPlugin, type WorkerBuild, type WorkerFacts } from './workers.ts'

const MODEL = /\.(?:glb|gltf|vrma?)$/
/** Everything that `squeeze3D()` changes. */
const THREE_D = /\.(?:glb|gltf|vrma?|hdr|exr|ply)$/

/** Why a worker cannot open a new model. */
export interface Refusal {
  decoder: Decoder
  reason: string
}

/** What `squeeze3D()` adds to files. The decoders of the originals are the task of the game. */
const ADDED: readonly Decoder[] = ['Meshopt', 'KTX2']

/** The settings of `squeeze3D()` for models without a decoder. */
const settingsWithout = (decoders: Iterable<Decoder>, file: string): string => {
  const settings = [...new Set(decoders)].map((decoder) =>
    decoder === 'KTX2' ? "textures: 'webp'" : "geometry: 'quantize'",
  )
  return `models: { models: { '**/${path.basename(file)}': { ${settings.join(', ')} } } }`
}

/** The decoders that a new model needs, and that its original did not. */
async function addedDecoders(created: readonly Decoder[], original: string): Promise<Decoder[]> {
  const before = await decodersFor(original)
  return ADDED.filter((name) => created.includes(name) && !before.includes(name))
}

/** The engines that load the models of a project. */
export function modelEngines(root: string, { engine }: ModelOptions): Engine[] {
  const engines = engine
    ? [engine].flat().flatMap((name) => ENGINES[name as EngineName] ?? [])
    : detectEngines(root)
  return engines.filter(({ models }) => models)
}

/** Whether `squeeze3D()` can connect its decoders without a new file. */
function connectsWithoutFiles(engines: readonly Engine[], { models, ...general }: ModelOptions): boolean {
  if (engines.some(({ name }) => name === 'babylon')) return false
  return [general, ...Object.values(models ?? {})].every(
    ({ mode, textures }) => (textures ?? (mode === 'full' ? 'ktx2' : 'webp')) !== 'ktx2',
  )
}

export interface WorkerRequest {
  name: string
  parts: Parts
  /** The options of `squeeze3D()`. */
  models: ModelOptions | false
  config(): ResolvedConfig
  /** More plugins for a worker, which come before the others. */
  create?(worker: () => WorkerBuild): { plugins: PluginOption[]; offline?(): Offline }
}

type ResolveId = Extract<NonNullable<Plugin['resolveId']>, { handler: unknown }>

/** Lets workers use the same models, sounds and videos as the page, and collects what is known about them. */
export function supportWorkers(request: WorkerRequest): { plugin: Plugin; workers: Workers } {
  const { name, parts, models, config, create } = request
  const workers = new Workers()

  const plugin = workersPlugin(name, (worker) => {
    const kept = new Map<string, readonly Refusal[]>()
    const changed = new Set<string>()
    const own = create?.(worker)

    let known: Engine[] | undefined
    const engines = (): Engine[] => (known ??= models ? modelEngines(config().root, models) : [])
    const connects = (): boolean =>
      models !== false && (!worker().isHomeless || connectsWithoutFiles(engines(), models))
    /** The decoders that do not work here with any of these engines. */
    const refusalsOf = (all: readonly Engine[]): Refusal[] =>
      ADDED.flatMap((decoder) => {
        const refuse = (reason: string): Refusal => ({ decoder, reason })
        if (!connects()) return refuse(`a worker inside of another script cannot load a ${decoder} decoder`)
        const others = all.filter(({ inWorkers }) => !inWorkers.includes(decoder))
        const names = others.map(({ title }) => title).join(' and ')
        return names ? refuse(`${names} cannot use a ${decoder} decoder in a worker`) : []
      })

    /** The models of a worker stay as they are when nobody can open the new ones there. */
    const modelsInWorker = (): Plugin[] => {
      const [first, decoders] = inWorker(parts.models)
      if (!first || !decoders) return []
      const { transform: _, ...imports } = first
      const { filter, handler } = first.resolveId as ResolveId
      const connect = decoders.resolveId as ResolveId
      return [
        {
          ...imports,
          resolveId: {
            filter: filter!,
            async handler(id, importer, options) {
              const found = await handler.call(this, id, importer, options)
              const file = (typeof found === 'object' ? found?.id : found || undefined)?.split('?')[0]
              const original = file && originOf(file)
              if (!original) return found
              const added = await addedDecoders(await decodersFor(file), original)
              const refusals = refusalsOf(engines()).filter(({ decoder }) => added.includes(decoder))
              if (refusals.length === 0) {
                if (MODEL.test(original)) changed.add(original)
                return found
              }
              kept.set(original, refusals)
              return this.resolve(id, importer, { ...options, skipSelf: true })
            },
          },
        },
        {
          // `new URL('./robot.glb', import.meta.url)` gets the same file as an import.
          name: `${first.name}-urls`,
          apply: 'build',
          enforce: 'pre',
          transform: {
            filter: {
              id: { exclude: /[?&](?:raw|url)\b/ },
              code: /new\s+URL[\s\S]*\.(?:glb|gltf|vrma?|hdr|exr|ply)\b/,
            },
            handler(code, id) {
              return transformReplaced(this, code, id, {
                pattern: THREE_D,
                config: config(),
                inlines: async (file) => !file.endsWith('.gltf') && isInlined(config(), file),
                replace: async (file) => {
                  const url = `${importPath(path.dirname(id.split('?')[0]!), file)}?url&no-inline`
                  const found = (await this.resolve(url, id))?.id.split('?')[0]
                  return found && originOf(found) ? path.normalize(found) : undefined
                },
                // `squeeze3D()` already says what is wrong with a model.
                fail: (error) => {
                  throw error
                },
              })
            },
          },
        },
        {
          ...decoders,
          resolveId: {
            filter: connect.filter!,
            handler(id, importer, options) {
              // The URL of a decoder would stop an inlined worker before it starts.
              if (!connects()) return undefined
              return connect.handler.call(this, id, importer, options)
            },
          },
        },
      ]
    }

    const last: Plugin = {
      name: `${name}:end`,
      enforce: 'post',
      transform: {
        filter: { id: /\?sprite$/, code: /\bjoinSounds\(/ },
        handler(_, id) {
          return this.error(
            `Without ffmpeg, players put the sounds of ${id.split('?')[0]} together, and browsers cannot do this in a ` +
              'worker. Install ffmpeg, or import the sprite in the page.',
          )
        },
      },
      generateBundle: {
        order: 'post',
        handler(_, bundle) {
          const build = worker()
          const modules = [...this.getModuleIds()]
          const readers = enginesWithLoader(modules)
          const facts = factsOf(build, bundle, {
            engines: importedEngines(modules),
            offline: own?.offline?.(),
            folders: modules.filter((id) => /\?(?:atlas|sprite)$/.test(id)).map((id) => id.split('?')[0]!),
            kept,
            unread: readers.length > 0 ? [] : [...changed],
            refusals: readers.length > 0 ? refusalsOf(readers) : [],
          })
          const needed = build.isHomeless && [...facts.originals.values()].flat().find(isPage)
          if (needed) {
            this.error(
              `${build.input} is a part of another script, because its import ends with "?worker&inline". So it ` +
                `cannot load files, and it needs one for ${originOf(needed)}. Import this in the page, or start ` +
                "the worker with new Worker(new URL('…', import.meta.url)).",
            )
          }
          workers.add(facts)
        },
      },
    }
    return [...(own?.plugins ?? []), ...modelsInWorker(), ...inWorker([...parts.audio, ...parts.video]), last]
  })
  return { plugin: { ...plugin, watchChange: rebuildWorkers(workers) }, workers }
}

/**
 * Vite only builds a worker again when one of its files changes. A new file in the folder of an atlas is not
 * one of them yet, so this says that the worker itself changed.
 */
const rebuildWorkers = (workers: Workers): NonNullable<Plugin['watchChange']> =>
  function (file, change) {
    const hook = this.environment.plugins.find(({ name }) => name === 'vite:worker')?.watchChange
    const tell = typeof hook === 'function' ? hook : hook?.handler
    for (const input of workers.usersOf(file)) void tell?.call(this, input, change)
  }

/** Whether a file holds all images or sounds of a folder, or the letters of a font. */
function isPage(file: string): boolean {
  const origin = originOf(file)
  if (origin === undefined) return false
  return FONT_FILE.test(origin) || (statSync(origin, { throwIfNoEntry: false })?.isDirectory() ?? false)
}

/** The description of a model in the output. */
function descriptionOf({ fileName, source }: Rolldown.OutputAsset): string {
  if (fileName.endsWith('.gltf')) return textOf(source)
  const data = Buffer.from(source)
  return data.length < 20 ? '' : data.toString('utf8', 20, 20 + data.readUInt32LE(12))
}

/**
 * Nobody knows which files in `public/` a worker loads. So all models stay as they are that it could not
 * open. Returns their paths, with the reasons.
 */
export async function keepPublicModels(
  config: Pick<ResolvedConfig, 'publicDir'>,
  bundle: Rolldown.OutputBundle,
  workers: readonly WorkerFacts[],
): Promise<Map<string, Refusal[]>> {
  const refusals = workers.flatMap((facts) => facts.refusals)
  const kept = new Map<string, Refusal[]>()
  if (refusals.length === 0) return kept
  for (const { file, name } of await publicFiles(config, MODEL)) {
    const created = bundle[name]
    if (created?.type !== 'asset') continue
    const text = descriptionOf(created)
    const added = await addedDecoders(decodersIn(text), file)
    const reasons = refusals.filter(({ decoder }) => added.includes(decoder))
    if (reasons.length === 0) continue
    kept.set(file, reasons)
    // Vite already copied the original.
    delete bundle[name]
    if (!name.endsWith('.gltf')) continue
    for (const { uri } of (JSON.parse(text) as { buffers?: { uri?: string }[] }).buffers ?? []) {
      if (uri) delete bundle[path.posix.join(path.posix.dirname(name), decodeURIComponent(uri))]
    }
  }
  return kept
}

/** What a user has to know about the models of the workers, as full sentences. */
export async function modelWarnings(
  root: string,
  bundle: Rolldown.OutputBundle,
  workers: readonly WorkerFacts[],
  keptInPublic: ReadonlyMap<string, readonly Refusal[]>,
  pageModules: readonly string[],
): Promise<string[]> {
  const nameOf = (file: string): string => path.relative(root, file).replaceAll(path.sep, '/')
  const list = (files: Iterable<string>): string => [...new Set([...files].map(nameOf))].toSorted().join(', ')
  const messages: string[] = []

  const files = new Map<string, { decoder: Decoder; names: string[] }>()
  for (const [file, refusals] of [...workers.flatMap((facts) => [...facts.kept]), ...keptInPublic]) {
    for (const { decoder, reason } of refusals) {
      const entry = files.get(reason) ?? { decoder, names: [] }
      entry.names.push(file)
      files.set(reason, entry)
    }
  }
  for (const [reason, { decoder, names }] of [...files].toSorted(([a], [b]) => (a < b ? -1 : 1))) {
    messages.push(
      `Some models stay as they are, because ${reason}: ${list(names)}. Settings such as ` +
        `${settingsWithout([decoder], names.toSorted()[0]!)} make them smaller without it.`,
    )
  }
  for (const { input, unread } of workers) {
    if (unread.length === 0) continue
    messages.push(
      `${nameOf(input)} imports ${list(unread)}, and only an engine can open the new file. If the worker reads ` +
        'the file itself, add it to "exclude" of "models".',
    )
  }

  // The page can also send the URL of a model to a worker.
  const refusals = workers.flatMap((facts) => facts.refusals)
  if (refusals.length === 0 || enginesWithLoader(pageModules).length > 0) return messages
  const sent = new Map<string, Decoder[]>()
  for (const file of Object.values(bundle)) {
    if (file.type !== 'asset' || !MODEL.test(file.fileName)) continue
    for (const name of file.originalFileNames) {
      const original = originOf(path.resolve(root, name))
      if (!original) continue
      const added = await addedDecoders(decodersIn(descriptionOf(file)), original)
      const missing = added.filter((name) => refusals.some(({ decoder }) => decoder === name))
      if (missing.length > 0) sent.set(original, missing)
    }
  }
  const [first] = [...sent.keys()].toSorted()
  if (first) {
    messages.push(
      `The page imports ${list(sent.keys())}, but a worker opens the models, and the new files do not work there. ` +
        `Use settings such as ${settingsWithout([...sent.values()].flat(), first)}.`,
    )
  }
  return messages
}
