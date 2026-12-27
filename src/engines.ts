import { existsSync } from 'node:fs'
import { findInstalled, packageDir, versionOf } from '@squeezekit/vite-plugin-squeeze-3d/tools'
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
}

export const ENGINES: Record<EngineName, Engine> = {
  three: {
    name: 'three',
    title: 'three.js',
    packages: ['three'],
    mipmaps: true,
    avif: true,
    models: true,
  },
  babylon: {
    name: 'babylon',
    title: 'Babylon.js',
    packages: ['@babylonjs/core', 'babylonjs'],
    mipmaps: true,
    avif: true,
    models: true,
  },
  playcanvas: {
    name: 'playcanvas',
    title: 'PlayCanvas',
    packages: ['playcanvas'],
    mipmaps: true,
    avif: false,
    models: true,
  },
  pixi: {
    name: 'pixi',
    title: 'PixiJS',
    packages: ['pixi.js'],
    mipmaps: false,
    avif: true,
    models: false,
  },
  pixi3d: {
    name: 'pixi3d',
    title: 'PixiJS 3D',
    packages: ['@pixi/3d'],
    mipmaps: true,
    avif: true,
    models: true,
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
