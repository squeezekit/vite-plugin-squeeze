// This file becomes a part of the game. It has to stay small, and works in all browsers.
import { LIST_ID, shortName, type SizeList } from './list.ts'

/** Browsers have it, but not workers and servers. */
declare const document:
  | { baseURI: string; getElementById(id: string): { textContent: string | null } | null }
  | undefined
declare const location: { href: string }

let page = typeof document === 'undefined' ? undefined : document

let list: SizeList | undefined

function find(url: string): number | undefined {
  // They are already here, as a part of a script.
  if (/^(?:data|blob):/.test(url)) return 0
  list ??= JSON.parse(page?.getElementById(LIST_ID)?.textContent || '{}') as SizeList
  let path: string
  try {
    path = decodeURIComponent(new URL(url, 'http://localhost').pathname)
  } catch {
    return undefined
  }
  // Nobody knows which part of the path is the folder of the game, so the longest match counts.
  for (let start = path.indexOf('/') + 1; start > 0; start = path.indexOf('/', start) + 1) {
    const size = list[shortName(path.slice(start), list[''])]
    if (size !== undefined) return size
  }
  return undefined
}

/**
 * How many bytes a file has that your game loads, or several files together. These are the bytes
 * that loaders count, also when the server compresses.
 *
 * It is `undefined` when a file is unknown. In `vite dev`, this is always so.
 *
 * @example
 * import { Assets } from 'pixi.js'
 *
 * await Assets.load({ src: 'hero.png', progressSize: sizeOf('hero.png') }, onProgress)
 */
export function sizeOf(files: string | Iterable<string>): number | undefined {
  let sum = 0
  for (const url of typeof files === 'string' ? [files] : files) {
    const size = find(url)
    if (size === undefined) return undefined
    sum += size
  }
  return sum
}

/** The sizes of all files, in a form that only this module reads. */
export type FileSizes = Readonly<Record<string, number>>

/**
 * The sizes for a worker. Only a page knows them, so send them with your first message.
 *
 * @example
 * worker.postMessage({ canvas, sizes: getSizes() }, [canvas])
 */
export function getSizes(): FileSizes {
  find('/')
  return list ?? {}
}

/**
 * Takes the sizes that a page sent to this worker. Call it before `createProgress()` and
 * `sizeOf()`.
 *
 * @example
 * onmessage = ({ data }) => {
 *   setSizes(data.sizes)
 *   start(data.canvas)
 * }
 */
export function setSizes(sizes: FileSizes): void {
  list = sizes
  page ??= { baseURI: location.href, getElementById: () => null }
}

/** What your loaders tell a progress bar. Files that are not in its list change nothing. */
export interface Progress {
  /** A part of a file is here. `bytes` is everything so far, such as `loaded` of a progress event. */
  loaded(file: string, bytes: number): void
  /** A file is here. Also call it when a file cannot be loaded, or the bar never gets full. */
  done(file: string): void
}

/**
 * Follows how much of your files is loaded. It loads nothing itself.
 *
 * @param files The URLs of all files that belong to the progress bar.
 * @param onChange Gets a number that starts with 0 and only grows. It is exactly 1 when all files
 * are done.
 *
 * @example
 * const progress = createProgress([robot, ground], (share) => {
 *   bar.style.width = `${share * 100}%`
 * })
 * const manager = new LoadingManager()
 * manager.onProgress = progress.done
 */
export function createProgress(files: Iterable<string>, onChange: (share: number) => void): Progress {
  /** Loaders can report another form of the same URL. */
  const nameOf = (file: string): string => {
    try {
      return new URL(file, page?.baseURI).href
    } catch {
      return file
    }
  }
  const sizes = new Map([...files].map((file) => [nameOf(file), find(file)]))
  const known = [...sizes.values()].filter((size) => size !== undefined)
  let total = known.reduce((sum, size) => sum + size, 0)
  // An unknown file counts as much as others do. When all of them are unknown, this counts files.
  const average = Math.round(total / known.length) || 1
  total += average * (sizes.size - known.length)

  let sum = 0
  const here = new Map<string, number>()
  const update = (file: string, bytes: number, missing: number): void => {
    const name = nameOf(file)
    if (!sizes.has(name)) return
    const before = here.get(name) ?? 0
    const now = Math.min(Math.floor(bytes), (sizes.get(name) ?? average) - missing)
    // A loader can start again after an error.
    if (!(now > before)) return
    here.set(name, now)
    sum += now - before
    onChange(sum / total)
  }
  onChange(total > 0 ? 0 : 1)
  return {
    // The last byte waits for `done()`. Engines still work with a file after they have all bytes.
    loaded: (file, bytes) => update(file, bytes, 1),
    done: (file) => update(file, Infinity, 0),
  }
}
