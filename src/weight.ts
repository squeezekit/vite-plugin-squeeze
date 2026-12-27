import { statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { findOutput } from '@squeezekit/core'
import { readPage, readStyles, type Page } from '@squeezekit/core/pages'
import type { Rolldown } from 'vite'
import { firstFiles, withImports } from './measure.ts'

export type Kind = 'html' | 'scripts' | 'styles' | 'fonts' | 'images' | 'media' | 'others'

export interface LoadedFile {
  name: string
  kind: Kind
  /** What a server sends. */
  bytes: number
}

export interface PageWeight {
  name: string
  total: number
  kinds: Record<Kind, number>
  /** The largest ones first. */
  files: LoadedFile[]
  /** URLs of other servers. Nobody knows how large these files are. */
  elsewhere: string[]
  /** Scripts create the page, so the images that they show are not known. */
  empty: boolean
}

const KINDS: [Kind, RegExp][] = [
  ['html', /\.html?$/i],
  ['scripts', /\.[cm]?js$/i],
  ['styles', /\.css$/i],
  ['fonts', /\.(?:woff2?|ttf|otf)$/i],
  ['images', /\.(?:avif|webp|png|apng|jpe?g|jfif|gif|svg|ico|jxl)$/i],
  ['media', /\.(?:mp4|m4v|mov|webm|ogv|m4a|aac|mp3|og[ag]|opus|wav|flac)$/i],
]

/** Servers compress these. The other formats already are. */
const TEXT = /\.(?:html?|[cm]?js|css|svg|json|webmanifest|xml|txt|wasm|ttf|otf)$/i

const compress = promisify(gzip)

/** Measures what a new visitor downloads when a page of the build opens. */
export async function weighPages(bundle: Rolldown.OutputBundle, dir: string): Promise<PageWeight[]> {
  const sizes = new Map<string, Promise<number>>()
  const read = (name: string): Promise<Buffer> => readFile(path.join(dir, name))
  const bytesOf = (name: string): Promise<number> => {
    const known = sizes.get(name)
    if (known) return known
    const size = read(name).then(async (file) => (TEXT.test(name) ? await compress(file) : file).byteLength)
    sizes.set(name, size)
    return size
  }
  const inOutput = (name: string): string | undefined => {
    if (path.posix.normalize(name).startsWith('..')) return undefined
    return statSync(path.join(dir, name), { throwIfNoEntry: false })?.isFile() ? name : undefined
  }

  const weigh = async (name: string, page: Page, start: readonly string[]): Promise<PageWeight> => {
    const names = new Set(start)
    const elsewhere = new Set<string>()
    const add = (url: string, from: string): string | undefined => {
      if (/^(?:data|blob|about|javascript):|^#/i.test(url)) return undefined
      let found: { name: string } | undefined
      try {
        found = findOutput(url, from, inOutput)
      } catch {
        // The URL has a `%` that means nothing.
      }
      if (found) names.add(found.name)
      else if (/^(?:https?:)?\/\//i.test(url)) elsewhere.add(url)
      return found?.name
    }
    for (const url of page.urls) add(url, name)
    for (const url of page.styles) add(url, name)
    for (const file of withImports(bundle, names)) {
      // Scripts can import from other servers.
      if (inOutput(file)) names.add(file)
      else add(file, name)
    }
    const sheets = await Promise.all(
      [...names]
        .filter((file) => file.endsWith('.css'))
        .map(async (file) => ({ css: (await read(file)).toString(), name: file })),
    )
    const own = page.inlineStyles.map((css) => ({ css, name }))
    for (const { url, from } of readStyles([...sheets, ...own], page)) add(url, from)

    const files = await Promise.all(
      Array.from(names, async (file): Promise<LoadedFile> => {
        const kind = KINDS.find(([, pattern]) => pattern.test(file))?.[0] ?? 'others'
        return { name: file, kind, bytes: await bytesOf(file) }
      }),
    )
    const kinds = { html: 0, scripts: 0, styles: 0, fonts: 0, images: 0, media: 0, others: 0 }
    for (const { kind, bytes } of files) kinds[kind] += bytes
    return {
      name,
      total: files.reduce((sum, { bytes }) => sum + bytes, 0),
      kinds,
      files: files.toSorted((a, b) => b.bytes - a.bytes || (a.name < b.name ? -1 : 1)),
      elsewhere: [...elsewhere],
      empty: page.empty,
    }
  }

  const pages = Object.keys(bundle).filter((name) => name.endsWith('.html') && inOutput(name))
  const weights = await Promise.all(
    pages.map(async (name) => weigh(name, readPage((await read(name)).toString()), [name])),
  )
  if (pages.length === 0) {
    // Frameworks write their HTML later, but the files that every page starts with are known.
    const start = firstFiles(bundle)
    if (start.length > 0) weights.push(await weigh('', { ...readPage(''), empty: true }, start))
  }
  return weights.toSorted((a, b) => b.total - a.total || (a.name < b.name ? -1 : 1))
}
