import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { originOf, publicFiles, textOf } from '@squeezekit/core'
import type { Size } from '@squeezekit/core/textures'
import { measureModel } from '@squeezekit/vite-plugin-squeeze-3d/tools'
import { SOUND_FILE, measureSound } from '@squeezekit/vite-plugin-squeeze-audio/tools'
import { createFilter, type ResolvedConfig, type Rolldown } from 'vite'
import { KTX2, measureKtx2 } from './ktx2.ts'
import type { Workers } from './workers.ts'

/** What only the build of a worker knows about its files. */
export type WorkerFiles = Pick<Workers, 'originalsOf' | 'scriptOf'>

/** Something that needs memory: on the graphics card, or for sounds, in the browser. */
export interface Loaded {
  name: string
  memory: number
  /** `2048x1024`, what a model consists of, or how long a sound is. */
  details: string
}

export interface Measurements {
  files: number
  total: number
  /** Bytes before the game starts. Without `initial`, the build only knows the limits. */
  start: { least: number; most: number }
  textures: Loaded[]
  models: Loaded[]
  /** What sounds need when Web Audio has decoded all of them. */
  sounds: Loaded[]
  /** Globs in `initial` that match no file. */
  unmatched: string[]
  /** The first scripts of workers that `initial` leaves out. */
  workers: { name: string; bytes: number }[]
}

/** What is known about a texture. */
export interface Known extends Size {
  /** What the report calls it, when it is not one of the files of the user. */
  label?: string
  /** The files of the user that are in it, from the Vite root. */
  parts?: readonly string[]
}

interface OutputFile {
  name: string
  /** The path of the original from the Vite root. */
  source: string
  /** The absolute path of what the bundler emitted, which can be a file in a cache. */
  emitted: string | undefined
  bytes: number
}

export interface MeasureRequest {
  config: Pick<ResolvedConfig, 'root' | 'publicDir'>
  bundle: Rolldown.OutputBundle
  workers: WorkerFiles
  /** The folder of the output. */
  dir: string
  /** Whether Vite copied `public/`. */
  copiesPublic: boolean
  initial: readonly string[]
  /** Files for small screens, with the names of the large ones. Players load one of both. */
  small: ReadonlyMap<string, string>
  /** Whether the engine keeps smaller versions of each texture. */
  mipmaps: boolean
  /** What is known about a texture, by the path of its original or its new file. */
  facts(file: string): Known | undefined
}

/** Files that players never load. */
const HIDDEN = /\.map$|^\.vite\//

const relativeTo = (root: string, file: string): string => path.relative(root, file).replaceAll(path.sep, '/')

/** All files of the output with their sizes, without those that players never load. */
export async function outputFiles({
  config,
  bundle,
  workers,
  copiesPublic,
}: Pick<MeasureRequest, 'config' | 'bundle' | 'workers' | 'copiesPublic'>): Promise<Map<string, OutputFile>> {
  const files = new Map<string, OutputFile>()
  for (const [name, file] of Object.entries(bundle)) {
    if (HIDDEN.test(name)) continue
    if (file.type === 'chunk') {
      const source = file.facadeModuleId?.split('?')[0] ?? name
      const bytes = Buffer.byteLength(file.code)
      files.set(name, { name, source: relativeTo(config.root, source), emitted: undefined, bytes })
      continue
    }
    const script = workers.scriptOf(name)
    if (script) {
      const source = script.source ? relativeTo(config.root, script.source) : name
      files.set(name, { name, source, emitted: undefined, bytes: Buffer.byteLength(file.source) })
      continue
    }
    const [original] = workers.originalsOf(file)
    const emitted = original === undefined ? undefined : path.resolve(config.root, original)
    const source = emitted ? relativeTo(config.root, originOf(emitted) ?? emitted) : name
    files.set(name, { name, source, emitted, bytes: Buffer.byteLength(file.source) })
  }
  if (copiesPublic) {
    for (const { file, name } of await publicFiles(config, /./)) {
      const known = files.get(name)
      // A plugin can have replaced it with a file of the same name.
      if (known) Object.assign(known, { source: name, emitted: file })
      else if (!HIDDEN.test(name)) {
        files.set(name, { name, source: name, emitted: file, bytes: (await stat(file)).size })
      }
    }
  }
  return files
}

/** The first page of SvelteKit, which writes its HTML after the build. */
const SVELTEKIT = /(?:^|\/)immutable\/(?:entry\/(?:start|app)|nodes\/0)\./

/** Adds what scripts import, and the stylesheets that Vite loads with them. */
export function withImports(
  bundle: Rolldown.OutputBundle,
  names: Iterable<string>,
  workers?: WorkerFiles,
): Set<string> {
  const queue = [...names]
  const found = new Set<string>()
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (found.has(name)) continue
    found.add(name)
    const file = bundle[name]
    if (file?.type === 'chunk') queue.push(...file.imports, ...(file.viteMetadata?.importedCss ?? []))
    else queue.push(...(workers?.scriptOf(name)?.imports ?? []))
  }
  return found
}

/** The files that a browser loads for sure before it runs any code. */
export function firstFiles(bundle: Rolldown.OutputBundle): string[] {
  const names = Object.keys(bundle)
  const pages = Object.values(bundle).flatMap((file) =>
    file.type === 'asset' && file.fileName.endsWith('.html') ? file : [],
  )
  const page = pages.find(({ fileName }) => fileName === 'index.html') ?? pages[0]
  if (page) {
    const html = textOf(page.source)
    return [page.fileName, ...names.filter((name) => html.includes(path.posix.basename(name)))]
  }
  // Frameworks write their HTML later. Most of them have an entry for each page.
  const kit = names.filter((name) => SVELTEKIT.test(name))
  if (kit.length > 0) return kit
  const entries = Object.values(bundle).flatMap((file) =>
    file.type === 'chunk' && file.isEntry ? file.fileName : [],
  )
  return entries.length === 1 ? entries : []
}

/** A glob without a folder in front also finds files deeper down. */
const matcher = (pattern: string): ((name: string) => boolean) => {
  const clean = pattern.replace(/^(?:\.?\/)+/, '')
  return createFilter([clean, `**/${clean}`], null, { resolve: false })
}

/** Measures what a build wrote to the disk. */
export async function measureBuild(request: MeasureRequest): Promise<Measurements> {
  const { bundle, workers, dir, initial, small, mipmaps, facts } = request
  const files = await outputFiles(request)
  const all = [...files.values()]

  const start = firstFiles(bundle)
  const unmatched: string[] = []
  for (const pattern of initial) {
    const matches = matcher(pattern)
    const found = all.filter(({ name, source, emitted }) => {
      if (matches(source) || matches(name)) return true
      return (emitted && facts(emitted)?.parts?.some(matches)) || false
    })
    if (found.length === 0) unmatched.push(pattern)
    start.push(...found.map(({ name }) => small.get(name) ?? name))
  }
  const first = withImports(bundle, start, workers)
  const sum = (list: OutputFile[]): number => list.reduce((total, { bytes }) => total + bytes, 0)
  const total = sum(all)
  const least = sum(all.filter(({ name }) => first.has(name)))
  const most = initial.length > 0 ? least : sum(all.filter(({ name }) => !small.has(name)))

  const textures: Loaded[] = []
  const models: Loaded[] = []
  /** A worker can have the same file under another name, when the output has its own names for files. */
  const seen = new Set<string>()
  /** Videos are WebM files as well. A sound sprite comes from a folder. */
  const isFromSounds = async (source: string): Promise<boolean> => {
    if (SOUND_FILE.test(source)) return true
    const entry = await stat(path.resolve(request.config.root, source)).catch(() => undefined)
    return entry?.isDirectory() ?? false
  }
  /** An element can have a sound in two formats, and browsers only load one of them. */
  const sounds = new Map<string, Loaded>()
  await Promise.all(
    all.map(async ({ name, source, emitted }) => {
      if (emitted && seen.has(emitted)) return
      if (emitted) seen.add(emitted)
      const known = emitted && facts(emitted)
      if (known) {
        const { width, height, label = source } = known
        const memory = Math.round(width * height * 4 * (mipmaps ? 4 / 3 : 1))
        textures.push({ name: label, memory, details: `${width}x${height}` })
      } else if (KTX2.test(name)) {
        const texture = measureKtx2(await readFile(path.join(dir, name)))
        if (!texture) return
        const { width, height, memory, images } = texture
        const details = `${width}x${height}${images > 1 ? `, ${images} images` : ''}`
        textures.push({ name: source, memory, details })
      } else if (/\.(?:glb|gltf|vrma?)$/.test(name)) {
        // A file that nobody can read is already in the messages of `squeeze3D()`.
        const model = await measureModel(path.join(dir, name)).catch(() => undefined)
        if (!model) return
        const { memory, triangles, drawCalls } = model
        models.push({ name: source, memory, details: `${triangles} triangles, ${drawCalls} draw calls` })
      } else if (SOUND_FILE.test(name) || (name.endsWith('.webm') && (await isFromSounds(source)))) {
        const sound = await measureSound(path.join(dir, name))
        if (!sound) return
        const { memory, seconds, channels } = sound
        const layout = channels === 1 ? 'mono' : channels === 2 ? 'stereo' : `${channels} channels`
        if (memory <= (sounds.get(source)?.memory ?? 0)) return
        sounds.set(source, { name: source, memory, details: `${seconds.toFixed(1)} seconds, ${layout}` })
      }
    }),
  )
  const largest = (a: Loaded, b: Loaded): number => b.memory - a.memory || (a.name < b.name ? -1 : 1)
  return {
    files: all.length,
    total,
    start: { least, most },
    textures: textures.toSorted(largest),
    models: models.toSorted(largest),
    sounds: [...sounds.values()].toSorted(largest),
    unmatched,
    workers: all.flatMap(({ name, source, bytes }) =>
      initial.length > 0 && workers.scriptOf(name)?.isEntry && !first.has(name)
        ? { name: source, bytes }
        : [],
    ),
  }
}
