import { statSync } from 'node:fs'
import { originOf } from '@squeezekit/core'
import type { Plugin, PluginOption } from 'vite'
import { importedEngines } from './engines.ts'
import { FONT_FILE } from './letters.ts'
import type { Offline } from './offline.ts'
import type { Parts } from './parts.ts'
import { Workers, factsOf, inWorker, workersPlugin, type WorkerBuild } from './workers.ts'

export interface WorkerRequest {
  name: string
  parts: Pick<Parts, 'audio' | 'video'>
  /** More plugins for a worker, which come before the others. */
  create?(worker: () => WorkerBuild): { plugins: PluginOption[]; offline?(): Offline }
}

/**
 * Lets workers use the same sounds and videos as the page, and collects what is known about them.
 * `squeeze3D()` does the same for models without help.
 */
export function supportWorkers(request: WorkerRequest): { plugin: Plugin; workers: Workers } {
  const { name, parts, create } = request
  const workers = new Workers()

  const plugin = workersPlugin(name, (worker) => {
    const own = create?.(worker)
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
          const facts = factsOf(build, bundle, {
            engines: importedEngines(modules),
            offline: own?.offline?.(),
            folders: modules.filter((id) => /\?(?:atlas|sprite)$/.test(id)).map((id) => id.split('?')[0]!),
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
    return [...(own?.plugins ?? []), ...inWorker([...parts.audio, ...parts.video]), last]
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
