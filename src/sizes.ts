import { stat } from 'node:fs/promises'
import path from 'node:path'
import { textOf } from '@squeezekit/core'
import type { Rolldown } from 'vite'
import { LIST_ID, shortName, type SizeList } from './list.ts'
import type { Workers } from './workers.ts'

type OutputFile = Rolldown.OutputAsset | Rolldown.OutputChunk

export interface SizedFile {
  name: string
  bytes: number
}

/** Browsers and servers read these, and not the code of a game. */
const NOT_FOR_GAMES =
  /\.(?:html?|css|map|webmanifest)$|^(?:favicon|apple-touch-icon)[^/]*$|^(?:robots\.txt|sitemap\.xml|_headers|_redirects)$|(?:^|\/)\./i

const isPage = (file: OutputFile): file is Rolldown.OutputAsset =>
  file.type === 'asset' && file.fileName.endsWith('.html')

/** Whether the code asks for sizes. Some plugins move the scripts into the page. */
const asksForSizes = (file: OutputFile): boolean =>
  file.type === 'chunk' ? file.code.includes(LIST_ID) : isPage(file) && textOf(file.source).includes(LIST_ID)

/** Code that nobody uses is not in the output any more, so a game only pays for what it needs. */
export const needsSizes = (bundle: Rolldown.OutputBundle): boolean => Object.values(bundle).some(asksForSizes)

/** The workers that ask for sizes. Only the page has the list, so it has to send it. */
export const workersThatAsk = (bundle: Rolldown.OutputBundle, workers: Workers): string[] =>
  workers
    .in(bundle)
    .filter(({ scripts }) =>
      [...scripts.keys()].some((name) => {
        const file = bundle[name]
        return file?.type === 'asset' && textOf(file.source).includes(LIST_ID)
      }),
    )
    .map(({ input }) => input)

/** Some plugins write a second, compressed file next to each file. */
const COMPRESSED = /\.(?:gz|br|zst)$/

/** The files that the code of a game can load, from all files in the output. */
export function loadableFiles<T extends SizedFile>(
  bundle: Rolldown.OutputBundle,
  files: ReadonlyMap<string, T>,
  workers: Pick<Workers, 'scriptOf'>,
): T[] {
  const all = Object.values(bundle)
  const chunks = all.filter((file) => file.type === 'chunk')
  const imported = new Set(chunks.flatMap(({ viteMetadata }) => [...(viteMetadata?.importedAssets ?? [])]))
  const texts = all.flatMap((file) =>
    file.type === 'asset' && /\.(?:html|css)$/.test(file.fileName) ? textOf(file.source) : [],
  )
  return [...files.values()].filter(({ name }) => {
    if (NOT_FOR_GAMES.test(name)) return false
    if (COMPRESSED.test(name) && files.has(name.replace(COMPRESSED, ''))) return false
    const file = bundle[name]
    if (file?.type === 'chunk' || workers.scriptOf(name)) return false
    // Code can put a fixed name together, such as `level-${number}.json`.
    if (!file || file.names.length === 0) return true
    // The others have a hash in their name, so a script has to contain it.
    const base = path.posix.basename(name)
    if (imported.has(name) && !texts.some((text) => text.includes(base))) return true
    return chunks.some(({ code }) => code.includes(base))
  })
}

/** With more files than any game has, there is no seed that works for all of them. */
const MOST_SEEDS = 10

export function createList(files: Iterable<SizedFile>): SizeList {
  const sizes = new Map([...files].map(({ name, bytes }) => [name.normalize(), bytes]))
  const names = [...sizes.keys()].toSorted()
  // Two files have the same short name in one of 2,000 games with 2,000 files.
  for (let seed = 0; ; seed++) {
    const list = new Map<string, number>()
    const twice = new Set<string>()
    for (const name of names) {
      const short = shortName(name, seed)
      if (list.has(short)) twice.add(short)
      list.set(short, sizes.get(name)!)
    }
    if (twice.size > 0 && seed < MOST_SEEDS) continue
    // An unknown size is better than a wrong one.
    for (const short of twice) list.delete(short)
    return { ...(seed > 0 && { '': seed }), ...Object.fromEntries(list) }
  }
}

/** Whether a page loads a script that asks for sizes, at once or later. */
function reaches(bundle: Rolldown.OutputBundle, html: string): boolean {
  if (html.includes(LIST_ID)) return true
  const queue = Object.keys(bundle).filter((name) => html.includes(path.posix.basename(name)))
  const seen = new Set<string>()
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    const file = bundle[name]
    if (seen.has(name) || file?.type !== 'chunk') continue
    if (asksForSizes(file)) return true
    seen.add(name)
    queue.push(...file.imports, ...file.dynamicImports)
  }
  return false
}

/**
 * Right before the first script, because an `async` one can run before the rest of the page is
 * there. Browsers look for the encoding only at the start of a file, so it stays in front.
 */
function placeIn(html: string): number {
  const encoding = html.search(/<meta\s[^>]*charset/i)
  for (const { 0: found, index } of html.matchAll(/<!--[\s\S]*?-->|<script\b/gi)) {
    if (!found.startsWith('<!--') && index > encoding) return index
  }
  return html.indexOf('>', encoding) + 1
}

/**
 * Writes the list into the pages that need it, and returns their names.
 *
 * It is not in a script. Scripts already have a hash in their name when the sizes are final. A
 * browser would keep an old script, because the new one has the same name. It always asks for a
 * new HTML file, or it would not find any new script either.
 */
export function addToPages(bundle: Rolldown.OutputBundle, list: SizeList): string[] {
  const names: string[] = []
  for (const file of Object.values(bundle)) {
    if (!isPage(file)) continue
    const html = textOf(file.source)
    if (!reaches(bundle, html)) continue
    names.push(file.fileName)
    // The function can be in the config twice.
    if (html.includes(`id="${LIST_ID}"`)) continue
    const element = `<script type="application/json" id="${LIST_ID}">${JSON.stringify(list)}</script>\n`
    const place = placeIn(html)
    file.source = html.slice(0, place) + element + html.slice(place)
  }
  return names
}

/** The files that have another size on the disk, because a plugin changed them later. */
export async function changedFiles(dir: string, files: SizedFile[]): Promise<string[]> {
  const changed = await Promise.all(
    files.map(async ({ name, bytes }) => {
      const real = await stat(path.join(dir, name)).catch(() => undefined)
      return real?.size === bytes ? [] : [name]
    }),
  )
  return changed.flat()
}
