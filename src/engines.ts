import { existsSync } from 'node:fs'
import { findInstalled, packageDir, versionOf } from '@squeezekit/vite-plugin-squeeze-3d/tools'
import type { Decoder } from './needs.ts'
import type { EngineName } from './options.ts'

/** What the plugin has to know about an engine. */
export interface Engine {
  name: EngineName
  title: string
  /** The packages that show that a project uses the engine. */
  packages: string[]
  /** Keeps smaller versions of each texture on the graphics card, which need a third more memory. */
  mipmaps: boolean
  /** Can load AVIF files as textures. */
  avif: boolean
  /** Can load models, so `squeeze3D()` knows it. */
  models: boolean
  /** The modules that open models. */
  loader: RegExp | undefined
  /** The decoders of `squeeze3D()` that also work in a worker. */
  inWorkers: readonly Decoder[]
  /**
   * What it opens in KTX2 files, also with Zstandard: 0 is Basis Universal, and the others are formats of
   * Vulkan.
   */
  ktx2: readonly number[]
}

/** RGBA with 8 bits, for numbers and for colors. */
const RGBA8 = [37, 43]
/** What the `KTX2Loader` of three.js calls `FORMAT_MAP`. */
const THREE_FORMATS = [
  // One, two and four channels, and those with more bits
  [9, 15, 16, 22, 37, 43, 76, 83, 91, 97, 100, 103, 109, 122, 123],
  // BC1 to BC7
  [131, 132, 133, 134, 137, 138, 139, 140, 141, 142, 145, 146],
  // ETC2, EAC and PVRTC
  [148, 152, 153, 154, 155, 156, 1000054000, 1000054001, 1000054004, 1000054005],
  // ASTC
  [157, 158, 165, 166, 1000066000, 1000066004],
].flat()

export const ENGINES: Record<EngineName, Engine> = {
  three: {
    name: 'three',
    title: 'three.js',
    packages: ['three'],
    mipmaps: true,
    avif: true,
    models: true,
    loader: /[\\/]GLTFLoader\.js$/,
    // Its loader for KTX2 is only connected in a page, because it needs an element there.
    inWorkers: ['Meshopt'],
    ktx2: [0, ...THREE_FORMATS],
  },
  babylon: {
    name: 'babylon',
    title: 'Babylon.js',
    packages: ['@babylonjs/core', 'babylonjs'],
    mipmaps: true,
    avif: true,
    models: true,
    loader: /[\\/]node_modules[\\/](?:@babylonjs[\\/]|babylonjs-)loaders[\\/]/,
    // It loads the one for Meshopt with `importScripts()`, which most workers do not allow.
    inWorkers: ['KTX2'],
    ktx2: [0, ...RGBA8],
  },
  playcanvas: {
    name: 'playcanvas',
    title: 'PlayCanvas',
    packages: ['playcanvas'],
    mipmaps: true,
    avif: false,
    models: true,
    loader: /[\\/]node_modules[\\/]playcanvas[\\/]/,
    inWorkers: ['Meshopt', 'KTX2'],
    ktx2: [0],
  },
  pixi: {
    name: 'pixi',
    title: 'PixiJS',
    packages: ['pixi.js'],
    mipmaps: false,
    avif: true,
    models: false,
    loader: undefined,
    inWorkers: [],
    ktx2: [0, ...RGBA8],
  },
  pixi3d: {
    name: 'pixi3d',
    title: 'PixiJS 3D',
    packages: ['@pixi/3d'],
    mipmaps: true,
    avif: true,
    models: true,
    loader: /[\\/]node_modules[\\/]@pixi[\\/]3d[\\/]/,
    inWorkers: ['Meshopt', 'KTX2'],
    ktx2: [0, ...RGBA8],
  },
}

const ALL = Object.values(ENGINES)

/** The engines in the `package.json` of the project. */
export function detectEngines(root: string): Engine[] {
  const names = findInstalled(
    root,
    ALL.flatMap(({ packages }) => packages),
  )
  return ALL.filter(({ packages }) => packages.some((name) => names.includes(name)))
}

/** The engines that the scripts of a build really import, by the paths of all modules. */
export function importedEngines(modules: Iterable<string>): Engine[] {
  const found = new Set<Engine>()
  for (const id of modules) {
    const [, name] = /.*[\\/]node_modules[\\/]((?:@[^\\/]+[\\/])?[^\\/]+)/.exec(id) ?? []
    const engine = name && ALL.find(({ packages }) => packages.includes(name.replace('\\', '/')))
    if (engine) found.add(engine)
  }
  return ALL.filter((engine) => found.has(engine))
}

/** The engines that open models, by the paths of all modules. */
export const enginesWithLoader = (modules: readonly string[]): Engine[] =>
  ALL.filter(({ loader }) => loader && modules.some((id) => loader.test(id)))

/** `three.js 0.188.0` */
export function describeEngine({ title, packages }: Engine, root: string): string {
  for (const name of packages) {
    try {
      const dir = packageDir(name, root)
      if (existsSync(dir)) return `${title} ${versionOf(dir)}`
    } catch {
      // Another package can have the engine.
    }
  }
  return title
}
