import { readFileSync } from 'node:fs'
import { findPackageJSON } from 'node:module'
import type * as HarfBuzz from 'harfbuzzjs'
import type { Step } from './field.ts'

/** What this file needs from a font: outlines, widths and the space between two letters. */

/** Changes when the same font can give other letters. */
export const FONT_TOOLS: string = ['harfbuzzjs', 'woff2-encoder']
  .map((name) => {
    const file = findPackageJSON(name, import.meta.url)!
    return `${name}@${(JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version}`
  })
  .join()

/** The files that `?msdf` reads. */
export const FONT_FILE = /\.(?:ttf|otf|woff2)$/i

const range = (from: number, to: number): number[] =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i)
const codesOf = (text: string): number[] => Array.from(text, (char) => char.codePointAt(0)!)

const ASCII = range(0x20, 0x7e)

/** Characters with a name, so that nobody has to write them all down. */
export const CHARACTERS: Readonly<Record<string, readonly number[]>> = {
  ascii: ASCII,
  /**
   * The languages of Europe with Latin letters, and Turkish and Azerbaijani, because the names of players
   * come from everywhere. It has no letters that languages do not use any more, such as `ŉ`.
   */
  latin: [
    ...ASCII,
    ...range(0xa0, 0xff).filter((code) => code !== 0xad),
    ...range(0x100, 0x17e).filter((code) => code !== 0x138 && code !== 0x149),
    ...codesOf('ƏəȘșȚțẞ–—‘’‚“”„†‡•…‰′″‹›€₺™−'),
  ],
  vietnamese: [...codesOf('ĂăÂâĐđÊêĨĩÔôƠơŨũƯư₫'), ...range(0x1ea0, 0x1ef9)],
  greek: range(0x384, 0x3ce).filter((code) => ![0x38b, 0x38d, 0x3a2].includes(code)),
  cyrillic: [...range(0x400, 0x45f), 0x490, 0x491, ...codesOf('«»№₴₽')],
}

/** Shapes a letter alone, without ligatures and other changes to it. Only the space between letters stays. */
const PLAIN = ['ccmp', 'locl', 'rlig', 'rclt', 'calt', 'clig', 'liga']

/** Letters of one script. The space between letters is different for each script. */
const SCRIPTS: readonly (readonly [tag: string, pattern: RegExp])[] = [
  ['Latn', /\p{Script=Latin}/u],
  ['Grek', /\p{Script=Greek}/u],
  ['Cyrl', /\p{Script=Cyrillic}/u],
  ['Armn', /\p{Script=Armenian}/u],
  ['Geor', /\p{Script=Georgian}/u],
]
const COMMON = /\p{Script=Common}/u

/** Characters that nobody sees on purpose. A font without them misses nothing. */
const INVISIBLE = /[\p{Z}\p{Cc}\p{Cf}]/u

/** Characters that need others next to them, which engines cannot do with single letters. */
const JOINED =
  /[\p{M}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** A letter of a font. All numbers are pixels. */
export interface Letter {
  code: number
  /** How far the next letter is away. */
  advance: number
  /** Nothing for a space. */
  outline: Step[]
}

export interface Letters {
  letters: Letter[]
  /** Characters that the font does not have. */
  missing: number[]
  /** Characters that only look right when they are joined with others. */
  joined: number[]
  /** From the top of a line to the line on which letters stand, and from there to the bottom. */
  ascender: number
  descender: number
  lineGap: number
  /** The space between two letters, when it is not the usual one. */
  kerning: Pair[]
  /** The license of the font forbids to put it into something. */
  isLocked: boolean
}

export type Pair = [first: number, second: number, amount: number]

export interface LettersRequest {
  /** The height of a line without extra space, in pixels. */
  size: number
  /** `undefined` for all characters of the font. */
  characters: readonly number[] | undefined
  /** Settings of a variable font, such as `{ wght: 700 }`. */
  axes: Readonly<Record<string, number>>
}

/** An error whose message is for the user. */
export class FontError extends Error {}

async function unpack(input: Buffer): Promise<Uint8Array> {
  switch (input.toString('latin1', 0, 4)) {
    case 'wOF2': {
      const { decompress } = await import('woff2-encoder')
      return decompress(input).catch(() => {
        throw new FontError('it is broken')
      })
    }
    case '\0\x01\0\0':
    case 'OTTO':
    case 'true':
      return input
    default:
      throw new FontError('it is not a TTF, OTF or WOFF2 file')
  }
}

/** Finds the space between all letters of one script, with the numbers and signs that all scripts share. */
function kerningOf(
  { Buffer: Text, Direction, Feature, shape }: typeof HarfBuzz,
  font: HarfBuzz.Font,
  letters: readonly { code: number; glyph: number; advance: number }[],
  smallest: number,
): Pair[] {
  const features = PLAIN.map((tag) => new Feature(tag, 0))
  const pairs: Pair[] = []
  const isCommon = letters.map(({ code }) => COMMON.test(String.fromCodePoint(code)))
  let isFirst = true
  for (const [script, pattern] of SCRIPTS) {
    const own = letters.filter(({ code }, i) => isCommon[i] || pattern.test(String.fromCodePoint(code)))
    if (!own.some(({ code }) => pattern.test(String.fromCodePoint(code)))) continue
    for (const first of own) {
      // One text has all pairs with this letter: `AAABACAD`.
      const text = new Text()
      text.addCodePoints(own.flatMap(({ code }) => [first.code, code]))
      text.setDirection(Direction.LTR)
      text.setScript(script)
      text.setLanguage('en')
      shape(font, text, features)
      const placed = text.getGlyphInfosAndPositions()
      if (placed.length !== own.length * 2) continue
      for (const [i, second] of own.entries()) {
        const isShared =
          COMMON.test(String.fromCodePoint(first.code)) && COMMON.test(String.fromCodePoint(second.code))
        if (isShared && !isFirst) continue
        const { codepoint, xAdvance = 0 } = placed[i * 2]!
        if (codepoint !== first.glyph || placed[i * 2 + 1]!.codepoint !== second.glyph) continue
        const amount = xAdvance - first.advance
        if (Math.abs(amount) >= smallest) pairs.push([first.code, second.code, amount])
      }
    }
    isFirst = false
  }
  return pairs
}

/** Reads the letters of a font. */
export async function readLetters(
  input: Buffer,
  { size, characters, axes }: LettersRequest,
): Promise<Letters> {
  const data = await unpack(input)
  const harfbuzz = await import('harfbuzzjs')
  const face = new harfbuzz.Face(new harfbuzz.Blob(data))
  const known = Array.from(face.collectUnicodes())
  if (known.length === 0) throw new FontError('it has no characters, or it is broken')
  const font = new harfbuzz.Font(face)
  const chosen = Object.entries(axes)
  const infos = face.getAxisInfos()
  for (const [tag, value] of chosen) {
    const info = infos[tag]
    if (!info) {
      const names = Object.keys(infos)
      const hint =
        names.length > 0
          ? `it can only change ${names.join(', ')}`
          : 'it is not a variable font. Use the file with the weight that you need'
      throw new FontError(`it has no setting "${tag}", because ${hint}`)
    }
    if (value < info.min || value > info.max)
      throw new FontError(`"${tag}" has to be between ${info.min} and ${info.max}, got ${value}`)
  }
  if (chosen.length > 0) font.setVariations(chosen.map(([tag, value]) => new harfbuzz.Variation(tag, value)))

  const scale = size / face.upem
  const wanted = [...new Set(characters ?? known)].toSorted((a, b) => a - b)
  const found: { code: number; glyph: number; advance: number; outline: Step[] }[] = []
  const missing: number[] = []
  const joined: number[] = []
  for (const code of wanted) {
    const char = String.fromCodePoint(code)
    const isInvisible = INVISIBLE.test(char)
    // A line break is not a letter.
    if (/\p{Cc}/u.test(char)) continue
    const glyph = font.nominalGlyph(code)
    const outline = glyph ? font.glyphToJson(glyph) : []
    if (!glyph || (outline.length === 0 && !isInvisible)) {
      if (!isInvisible && characters) missing.push(code)
      continue
    }
    if (JOINED.test(char)) {
      // Nobody asked for them when all characters are used.
      if (characters) joined.push(code)
      else continue
    }
    found.push({
      code,
      glyph,
      advance: font.glyphHAdvance(glyph),
      outline: outline.map(({ type, values }) => ({
        type,
        // In fonts, y goes up.
        values: values.map((value, i) => (i % 2 === 0 ? value : -value) * scale),
      })),
    })
  }
  const { ascender, descender, lineGap } = font.hExtents()
  const license = face.referenceTable('OS/2')
  // Smaller amounts are not visible, and there are many of them.
  const pairs = kerningOf(harfbuzz, font, found, face.upem / 200)
  return {
    letters: found.map(({ code, advance, outline }) => ({ code, advance: advance * scale, outline })),
    missing,
    joined,
    ascender: ascender * scale,
    descender: -descender * scale,
    lineGap: lineGap * scale,
    kerning: pairs.map(([first, second, amount]) => [first, second, amount * scale]),
    isLocked: license !== undefined && license.length > 9 && (license[9]! & 0b1110) === 2,
  }
}
