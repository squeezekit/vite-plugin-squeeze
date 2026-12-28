import path from 'node:path'
import type { Plugin, PluginOption, ResolvedConfig, Rolldown } from 'vite'
import type { Engine } from './engines.ts'
import type { Offline } from './offline.ts'
import type { Refusal } from './worker-parts.ts'

/** How Vite recognizes imports such as `./game?worker&inline`. */
const WORKER = /[?&](?:shared)?worker(?:&|$)/
const INLINE = /[?&]inline\b/

type Bundle = Rolldown.OutputBundle

/** One build of a worker. Vite builds each worker alone, with its own plugins. */
export interface WorkerBuild {
  config: ResolvedConfig
  /** The path of the module that it starts with. */
  input: string
  /**
   * It is a text in another script, and not a file. Such a worker has no address that paths could start
   * from, so it cannot load files of the build.
   */
  isHomeless: boolean
}

export interface WorkerScript {
  /** The path of the module that it stands for. */
  source: string | undefined
  /** The worker starts with it. */
  isEntry: boolean
  imports: readonly string[]
}

/** What the plugins find out while Vite builds a worker. */
export interface WorkerNotes {
  engines: readonly Engine[]
  /** Knows which URLs of other servers are in the code. */
  offline: Offline | undefined
  /** The folders of atlases and sound sprites. */
  folders: readonly string[]
  /** Models that stay as they are, with the reasons. */
  kept: ReadonlyMap<string, readonly Refusal[]>
  /** Models that got a new file, when the worker has no engine that opens it. */
  unread: readonly string[]
  /** Why an engine in the worker cannot open all models. */
  refusals: readonly Refusal[]
}

/** What is known about a worker after it was built. */
export interface WorkerFacts extends WorkerNotes {
  /** The path of the module that it starts with. */
  input: string
  /** Its first script in the output. An inlined worker has none there. */
  entry: string
  /** All of its scripts by their names in the output. */
  scripts: ReadonlyMap<string, WorkerScript>
  /** The paths of the originals of its other files, by their names in the output. */
  originals: ReadonlyMap<string, readonly string[]>
  /** The modules of the workers that are a text in its scripts. */
  inlined: readonly string[]
}

const pathOf = (id: string): string => id.split('?')[0]!

/**
 * The plugins of a page do not run in the code of its workers. This one tells Vite which plugins do.
 * `create` is called for each build of a worker. Its plugins come after those that the user has there.
 */
export function workersPlugin(name: string, create: (worker: () => WorkerBuild) => PluginOption[]): Plugin {
  const inlined = new Set<string>()
  // This runs right before Vite builds the worker.
  const load: Plugin['load'] = {
    filter: { id: WORKER },
    handler(id) {
      if (INLINE.test(id)) inlined.add(pathOf(id))
      return undefined
    },
  }
  const plugins = (): PluginOption[] => {
    let config: ResolvedConfig
    let worker: WorkerBuild
    const start: Plugin = {
      name: `${name}:start`,
      enforce: 'pre',
      configResolved(final) {
        config = final
      },
      buildStart(options) {
        const [first = ''] = Object.values(options.input)
        const input = pathOf(first)
        const hasServer = /^(?:https?:)?\/\//i.test(config.base)
        worker = { config, input, isHomeless: inlined.has(input) && !hasServer }
      },
      // A worker can start other workers.
      load,
    }
    return [start, ...create(() => worker)]
  }
  return { name, enforce: 'pre', config: () => ({ worker: { plugins } }), load }
}

/**
 * Lets plugins of the page change the code of a worker too. They stay the same instances, so each file is
 * created and reported once. The page starts and finishes the build, so those hooks are left out.
 */
export const inWorker = (plugins: readonly Plugin[]): Plugin[] =>
  plugins.flatMap(({ name, enforce, apply, resolveId, load, transform }) =>
    resolveId || load || transform
      ? {
          name: `${name}:worker`,
          ...(enforce && { enforce }),
          ...(apply && { apply }),
          ...(resolveId && { resolveId }),
          ...(load && { load }),
          ...(transform && { transform }),
        }
      : [],
  )

/** The modules of the workers that these scripts contain as a text. */
const inlinedIn = (bundle: Bundle): string[] =>
  Object.values(bundle).flatMap((file) =>
    file.type === 'chunk'
      ? file.moduleIds.filter((id) => WORKER.test(id) && INLINE.test(id)).map((id) => pathOf(id))
      : [],
  )

/** Collects what Vite forgets when the files of a worker go into the output of the page. */
export function factsOf({ config, input }: WorkerBuild, bundle: Bundle, notes: WorkerNotes): WorkerFacts {
  const files = Object.values(bundle)
  const chunks = files.filter((file) => file.type === 'chunk')
  return {
    ...notes,
    input,
    entry: chunks.find(({ isEntry }) => isEntry)?.fileName ?? '',
    scripts: new Map(
      chunks.map(({ fileName, facadeModuleId, isEntry, imports }) => [
        fileName,
        { source: facadeModuleId ? pathOf(facadeModuleId) : undefined, isEntry, imports },
      ]),
    ),
    originals: new Map(
      files.flatMap((file) =>
        file.type === 'asset' && file.originalFileNames.length > 0
          ? [[file.fileName, file.originalFileNames.map((name) => path.resolve(config.root, name))] as const]
          : [],
      ),
    ),
    inlined: inlinedIn(bundle),
  }
}

/**
 * What the build of a page knows about its workers. With `vite build --watch`, a worker is only built
 * again when it changes, so this stays until then.
 */
export class Workers {
  readonly #facts = new Map<string, WorkerFacts>()

  add(facts: WorkerFacts): void {
    // The build for a server can give the same worker another name.
    this.#facts.set(`${facts.input}\n${facts.entry}`, facts)
  }

  clear(): void {
    this.#facts.clear()
  }

  /** The modules of the workers that use a folder with this file. */
  usersOf(file: string): string[] {
    const isInside = (folder: string): boolean => !path.relative(folder, file).startsWith('..')
    return [...this.#facts.values()].filter(({ folders }) => folders.some(isInside)).map(({ input }) => input)
  }

  /** The workers in an output. Vite leaves out those that no code starts. */
  in(bundle: Bundle): WorkerFacts[] {
    const all = [...this.#facts.values()].toReversed()
    const found = new Set(all.filter(({ entry }) => entry in bundle))
    const queue = [...inlinedIn(bundle), ...[...found].flatMap(({ inlined }) => inlined)]
    for (let input = queue.pop(); input !== undefined; input = queue.pop()) {
      const facts = all.find((one) => one.input === input)
      if (!facts || found.has(facts)) continue
      found.add(facts)
      queue.push(...facts.inlined)
    }
    return [...found].toSorted((a, b) => (a.input < b.input ? -1 : 1))
  }

  /** The paths of the originals of a file in the output, from the root or absolute. */
  originalsOf({ fileName, originalFileNames }: Rolldown.OutputAsset): readonly string[] {
    if (originalFileNames.length > 0) return originalFileNames
    return this.#find(({ originals }) => originals.get(fileName)) ?? []
  }

  /** The module and the imports of a script, by its name in the output. It is an asset there. */
  scriptOf(fileName: string): WorkerScript | undefined {
    return this.#find(({ scripts }) => scripts.get(fileName))
  }

  #find<T>(look: (facts: WorkerFacts) => T | undefined): T | undefined {
    for (const facts of this.#facts.values()) {
      const found = look(facts)
      if (found) return found
    }
    return undefined
  }
}
