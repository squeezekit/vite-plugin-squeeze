import { Messages, count, formatBytes, type ReportLevel } from '@squeezekit/core'
import type { Logger } from 'vite'
import type { Verdict } from './budget.ts'
import type { Loaded, Measurements } from './measure.ts'
import type { OtherServer } from './offline.ts'
import { PORTALS, type Budget } from './options.ts'
import { NAME } from './parts.ts'

interface TextureEntry {
  before: number
  after: number
  width: number
  height: number
  exact: boolean
  /** A KTX2 file with the same pixels. */
  packed?: boolean
  from: { width: number; height: number } | undefined
}

/** The files that `smallScreens` added. */
export interface SmallScreens {
  files: number
  bytes: number
  /** Why files have no small version. */
  missing: ReadonlyMap<string, string>
}

/** What happened with a folder that became an atlas. */
export interface AtlasEntry {
  /** How many images are in it. */
  images: number
  /** How many of them look like another one. */
  repeated: number
  before: number
  after: number
  /** The bytes of its versions for small screens. */
  small: number
  pages: { width: number; height: number; used: number }[]
  /** Why images are not in it. */
  missing: ReadonlyMap<string, string>
  /** Images that take so much space that the game should load them alone. */
  large: { name: string; width: number; height: number }[]
}

/** A font whose letters became a texture. */
export interface LettersEntry {
  label: string
  letters: number
  bytes: number
  width: number
  height: number
  /** Characters that the font does not have. */
  missing: string | undefined
}

/** The sizes for a progress bar. */
export interface Sizes {
  files: number
  /** What the list adds to each page. */
  bytes: number
  /** The pages that got the list. */
  pages: string[]
}

export interface Summary {
  engines: string[]
  measurements: Measurements
  servers: readonly OtherServer[]
  leftOut: readonly string[]
  budget: Budget | undefined
  verdict: Verdict | undefined
}

const memoryOf = (list: Loaded[]): number => list.reduce((sum, { memory }) => sum + memory, 0)

/** The largest ones, or all of them. */
const listed = (list: Loaded[], all: boolean): string[] =>
  (all ? list : list.slice(0, 3)).map(
    ({ name, memory, details }) => `    ${name}  ${formatBytes(memory)}, ${details}`,
  )

/** Collects what happened during a build and prints it once at the end. */
export class Report extends Messages {
  readonly #textures = new Map<string, TextureEntry>()
  readonly #atlases = new Map<string, AtlasEntry>()
  readonly #letters = new Map<string, LettersEntry>()
  #small: SmallScreens | undefined
  #sizes: Sizes | undefined

  constructor(root: string, logger: Pick<Logger, 'info' | 'warn'>, level: ReportLevel) {
    super(NAME, root, logger, level)
  }

  texture(file: string, entry: TextureEntry): void {
    this.#textures.set(this.relative(file), entry)
  }

  atlas(folder: string, entry: AtlasEntry): void {
    this.#atlases.set(this.relative(folder), entry)
  }

  /** The same font can be there twice, with other settings. */
  letters(id: string, entry: LettersEntry): void {
    this.#letters.set(id, entry)
  }

  smallScreens(small: SmallScreens): void {
    this.#small = small
  }

  /** A build can have several outputs, and only one of them has the pages. */
  sizes(sizes: Sizes): void {
    if (!this.#sizes || sizes.pages.length > 0) this.#sizes = sizes
  }

  /** A game that asks for a file that is not there stops, so the reasons are not only for `'verbose'`. */
  #smallLines(verbose: boolean): string[] {
    if (!this.#small) return []
    const { files, bytes, missing } = this.#small
    // Atlases have their own line, also for their small versions.
    if (files + missing.size === 0 && [...this.#atlases.values()].some(({ small }) => small > 0)) return []
    const lines = [`  Small screens    ${count(files, 'file')} added, ${formatBytes(bytes)}`]
    const reasons = [...missing]
    const shown = verbose ? reasons : reasons.slice(0, 3)
    for (const [name, reason] of shown) lines.push(`    ${name} has no small version: ${reason}`)
    const others = reasons.length - shown.length
    if (others > 0) lines.push(`    and ${count(others, 'other file')}. "report": "verbose" lists all`)
    return lines
  }

  #atlasLines(verbose: boolean): string[] {
    const entries = [...this.#atlases].toSorted(([a], [b]) => (a < b ? -1 : 1))
    if (entries.length === 0) return []
    const sum = (valueOf: (entry: AtlasEntry) => number): number =>
      entries.reduce((total, [, entry]) => total + valueOf(entry), 0)
    const [before, after, small] = [
      sum((entry) => entry.before),
      sum((entry) => entry.after),
      sum((entry) => entry.small),
    ]
    const change = before > 0 ? ` (${Math.round((after / before - 1) * 100)}%)` : ''
    const lines = [
      `  Atlases          ${count(
        sum(({ images }) => images),
        'image',
      )} in ${count(
        sum(({ pages }) => pages.length),
        'file',
      )}, ${formatBytes(before)} -> ${formatBytes(after)}${change}${small > 0 ? `, and ${formatBytes(small)} for small screens` : ''}`,
    ]
    for (const [folder, { images, repeated, pages, missing, large }] of entries) {
      if (verbose) {
        const sizes = pages.map(
          ({ width, height, used }) => `${width}x${height}, ${Math.floor(used * 100)}% full`,
        )
        const twice = repeated > 0 ? `, ${repeated} look like others` : ''
        lines.push(`    ${folder}  ${count(images, 'image')}${twice}: ${sizes.join('; ')}`)
      }
      for (const { name, width, height } of large) {
        lines.push(
          `    ${folder}/${name} has ${width}x${height} pixels. Load it alone if it is not always on the screen`,
        )
      }
      // A game that asks for a sprite that is not there stops, so the reasons are not only for `'verbose'`.
      const reasons = [...missing]
      const shown = verbose ? reasons : reasons.slice(0, 3)
      for (const [name, reason] of shown) lines.push(`    ${folder}/${name} is not in the atlas: ${reason}`)
      const others = reasons.length - shown.length
      if (others > 0) lines.push(`    and ${count(others, 'other file')}. "report": "verbose" lists all`)
    }
    return lines
  }

  #letterLines(): string[] {
    const entries = [...this.#letters].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([, entry]) => entry)
    return entries.flatMap(({ label, letters, bytes, width, height, missing }, i) => [
      `  ${(i === 0 ? 'Letters' : '').padEnd(15)}  ${label}: ${count(letters, 'character')} in ${width}x${height} pixels, ${formatBytes(bytes)}`,
      ...(missing ? [`    the font has no ${missing}`] : []),
    ])
  }

  #textureLines(verbose: boolean): string[] {
    const entries = [...this.#textures].toSorted(([a], [b]) => (a < b ? -1 : 1))
    if (entries.length === 0) return []
    const sum = (key: 'before' | 'after'): number =>
      entries.reduce((total, [, entry]) => total + entry[key], 0)
    const [before, after] = [sum('before'), sum('after')]
    const { created, cached } = this.counts
    const lines = [
      `  Textures         ${count(entries.length, 'file')} from scripts, ${formatBytes(before)} -> ${formatBytes(after)} ` +
        `(${Math.round((after / before - 1) * 100)}%), ${created} created, ${cached} from cache`,
    ]
    const reduced = entries.filter(([, { from }]) => from).length
    if (reduced > 0)
      lines.push(`                   ${count(reduced, 'texture')} got fewer pixels because of "maxSize"`)
    if (!verbose) return lines
    for (const [file, { before: from, after: to, exact, packed }] of entries) {
      const note = exact ? ', exact, because it holds numbers' : packed ? ', the same pixels' : ''
      lines.push(`    ${file}  ${formatBytes(from)} -> ${formatBytes(to)}${note}`)
    }
    return lines
  }

  print({ engines, measurements, servers, leftOut, budget, verdict }: Summary): void {
    const { files, total, start, textures, models, sounds, unmatched, workers } = measurements
    const verbose = this.level === 'verbose'
    if (this.level !== false) {
      const lines = [
        [...engines, count(files, 'file'), formatBytes(total)].join(', '),
        ...this.#textureLines(verbose),
        ...this.#atlasLines(verbose),
        ...this.#letterLines(),
        ...this.#smallLines(verbose),
      ]
      if (this.#sizes && this.#sizes.pages.length > 0) {
        const { files: known, bytes, pages } = this.#sizes
        const where = pages.length === 1 ? pages[0] : `each of ${pages.length} pages`
        lines.push(`  Progress bar     knows ${count(known, 'file')}, with ${formatBytes(bytes)} in ${where}`)
      }
      lines.push(
        start.least === start.most
          ? `  Start            ${formatBytes(start.least)}`
          : `  Start            ${start.least > 0 ? `between ${formatBytes(start.least)} and` : 'at most'} ${formatBytes(start.most)}. "initial" can say what loads first`,
      )
      for (const { name, bytes } of workers) {
        lines.push(`    without the worker ${name}, ${formatBytes(bytes)}. "initial" can contain it too`)
      }
      const loaded = [...textures, ...models].toSorted((a, b) => b.memory - a.memory)
      if (loaded.length > 0) {
        const parts = [
          textures.length > 0 && `${count(textures.length, 'texture')} ${formatBytes(memoryOf(textures))}`,
          models.length > 0 && `${count(models.length, 'model')} ${formatBytes(memoryOf(models))}`,
        ].filter((part) => part !== false)
        lines.push(
          `  Graphics memory  ${formatBytes(memoryOf(loaded))} when all is loaded: ${parts.join(', ')}`,
        )
        lines.push(...listed(loaded, verbose))
      }
      if (sounds.length > 0) {
        lines.push(
          `  Sound memory     ${formatBytes(memoryOf(sounds))} when Web Audio decodes all of them: ${count(sounds.length, 'sound')}`,
          ...listed(sounds, verbose),
        )
      }
      if (servers.length > 0 && budget?.otherServers !== false) {
        lines.push(`  Other servers    ${count(servers.length, 'file')} can come from the internet:`)
        for (const { url, users } of servers) lines.push(`    ${url}  (${users.join(', ')})`)
      }
      if (leftOut.length > 0) {
        lines.push(
          `  Left out         decoders that no file needs: ${leftOut.join(', ')}. "offline": "all" adds them`,
        )
      }
      if (budget && verdict) {
        const title = budget.portal ? PORTALS[budget.portal].title : 'Budget'
        const { problems, notes } = verdict
        const result = problems.length > 0 ? count(problems.length, 'problem') : 'fits'
        lines.push(
          `  ${title.padEnd(15)}  ${problems.length === 0 && notes.length > 0 ? 'fits, as far as the build knows' : result}`,
        )
        for (const note of notes) lines.push(`    ${note}`)
      }
      if (verbose)
        for (const [where, reason] of this.reasons) lines.push(`  skipped ${where.trim()}: ${reason}`)
      this.info(lines.join('\n'))
    }
    if (this.#sizes?.pages.length === 0) {
      this.warn(
        `The code uses "${NAME}/progress", but Vite writes no HTML file for it here. ` +
          'So it does not know the sizes, and a progress bar counts files instead of bytes.',
      )
    }
    for (const pattern of unmatched) this.warn(`"initial" contains "${pattern}", but no file matches it.`)
    this.#textures.clear()
    this.#atlases.clear()
    this.#letters.clear()
    this.#small = undefined
    this.#sizes = undefined
    this.clear()
  }
}
