import { promisify } from 'node:util'
import { constants, zstdCompress, zstdDecompress } from 'node:zlib'
import type { Size } from '@squeezekit/core/textures'
import { Skip } from './half.ts'

/** Raise this when the same file and tools give another file. */
export const KTX2_VERSION = 1
/** Zstandard is a part of Node.js, so a new version of Node.js can write other bytes. */
export const KTX2_TOOLS: string = `zstd ${process.versions['zstd']}`

export const KTX2: RegExp = /\.ktx2$/i

/** The start of each KTX2 file. The numbers after it are little-endian. */
const START = Buffer.from('\xabKTX 20\xbb\r\n\x1a\n', 'latin1')
const HEADER = 80
/** The place, the length and the unpacked length of a level. */
const ENTRY = 24

/** How the levels of a file are packed. */
const NONE = 0
const BASIS_LZ = 1
const ZSTANDARD = 2

/** The number of UASTC in the description of the pixels. */
const UASTC = 166

/** A new file has to save at least this share. Less is not worth a file with another name. */
const LEAST = 0.01

const WRITER = 'KTXwriter'

interface Level {
  data: Buffer
  /** The number of bytes without Zstandard. */
  length: number
}

interface Ktx2 {
  /** The number of a Vulkan format, or 0 for Basis Universal. */
  format: number
  /** The kind of blocks that the pixels are stored in. */
  model: number
  packing: number
  /** What describes the colors, unchanged. */
  description: Buffer
  metadata: [key: string, value: Buffer][]
  /** The largest one comes first. */
  levels: Level[]
}

/** Reads a file as a whole, or throws when anything in it is not where it should be. */
function read(input: Uint8Array): Ktx2 {
  const file = Buffer.from(input.buffer, input.byteOffset, input.byteLength)
  const part = (start: number, length: number): Buffer => {
    if (start + length > file.length) throw new Error('it ends too early')
    return file.subarray(start, start + length)
  }
  if (!part(0, HEADER).subarray(0, START.length).equals(START)) throw new Error('it is not a KTX2 file')
  const number = (offset: number): number => file.readUInt32LE(offset)
  const long = (offset: number): number => Number(file.readBigUInt64LE(offset))
  const packing = number(44)
  // Only BasisLZ has data that all levels share.
  if (packing !== BASIS_LZ && long(72) > 0) throw new Error('it has data that nobody expects')

  const metadata: Ktx2['metadata'] = []
  const pairs = part(number(56), number(60))
  for (let offset = 0; offset < pairs.length;) {
    const length = pairs.readUInt32LE(offset)
    const pair = pairs.subarray(offset + 4, offset + 4 + length)
    const end = pair.indexOf(0)
    if (end < 0 || pair.length < length) throw new Error('its metadata is broken')
    metadata.push([pair.toString('utf8', 0, end), pair.subarray(end + 1)])
    offset += 4 + Math.ceil(length / 4) * 4
  }
  const count = Math.max(1, number(40))
  // The places of the levels come after the header.
  part(HEADER, count * ENTRY)
  const description = part(number(48), number(52))
  return {
    format: number(12),
    model: description.readUInt8(12),
    packing,
    description,
    metadata,
    levels: Array.from({ length: count }, (_, i) => {
      const at = HEADER + i * ENTRY
      const [data, length] = [part(long(at), long(at + 8)), long(at + 16)]
      if (packing === NONE && data.length !== length) throw new Error('one of its levels has another size')
      return { data, length }
    }),
  }
}

/** Writes a file with levels that Zstandard packed. `start` is the start of the original. */
function write(start: Uint8Array, { description, metadata, levels }: Ktx2): Buffer {
  const pairs = metadata.map(([key, value]) => {
    const pair = Buffer.concat([Buffer.from(`${key}\0`), value])
    const length = Buffer.alloc(4)
    length.writeUInt32LE(pair.length)
    return Buffer.concat([length, pair, Buffer.alloc(-pair.length & 3)])
  })
  const index = Buffer.alloc(levels.length * ENTRY)
  const header = Buffer.from(start.subarray(0, HEADER))
  const text = Buffer.concat(pairs)
  // PlayCanvas only opens files whose metadata comes right after the description.
  const describedAt = HEADER + index.length
  const textAt = describedAt + description.length
  header.writeUInt32LE(ZSTANDARD, 44)
  header.writeUInt32LE(describedAt, 48)
  header.writeUInt32LE(textAt, 56)
  header.writeUInt32LE(text.length, 60)
  header.fill(0, 64, HEADER)
  let offset = textAt + text.length
  // The smallest level comes first, so a player could show it before the others arrive.
  for (const [i, { data, length }] of [...levels.entries()].toReversed()) {
    index.writeBigUInt64LE(BigInt(offset), i * ENTRY)
    index.writeBigUInt64LE(BigInt(data.length), i * ENTRY + 8)
    index.writeBigUInt64LE(BigInt(length), i * ENTRY + 16)
    offset += data.length
  }
  return Buffer.concat([header, index, description, text, ...levels.map(({ data }) => data).toReversed()])
}

const pack = (data: Buffer): Promise<Buffer> =>
  promisify(zstdCompress)(data, {
    // Without the size, some decoders could not reserve the memory.
    pledgedSrcSize: data.length,
    params: {
      [constants.ZSTD_c_compressionLevel]: 22,
      [constants.ZSTD_c_contentSizeFlag]: 1,
    },
  })

async function unpack({ data, length }: Level): Promise<Buffer> {
  const unpacked = await promisify(zstdDecompress)(data)
  if (unpacked.length !== length) throw new Error('one of its levels has another size')
  return unpacked
}

/** The width and the height in the start of a KTX2 file. */
export const sizeOfKtx2 = (input: Buffer): Size => ({
  width: input.readUInt32LE(20),
  height: Math.max(1, input.readUInt32LE(24)),
})

export interface MeasuredKtx2 extends Size {
  /** Bytes on the graphics card. */
  memory: number
  /** How many textures are in it, for a list or for the sides of a cube. */
  images: number
}

/** Reads what a KTX2 file needs on the graphics card, or returns nothing when it is broken. */
export function measureKtx2(input: Buffer): MeasuredKtx2 | undefined {
  if (input.length < HEADER || !input.subarray(0, START.length).equals(START)) return undefined
  const { width, height } = sizeOfKtx2(input)
  const [depth, layers, faces, levels] = [28, 32, 36, 40].map((at) => Math.max(1, input.readUInt32LE(at)))
  const images = depth! * layers! * faces!
  if (input.length < HEADER + levels! * ENTRY) return undefined
  let memory = 0
  for (let i = 0; i < levels!; i++) {
    // Without BasisLZ, this is what the engine sends to the card. UASTC has the size of ASTC and BC7.
    const length = Number(input.readBigUInt64LE(HEADER + i * ENTRY + 16))
    const blocks = Math.ceil(width / 2 ** i / 4) * Math.ceil(height / 2 ** i / 4)
    memory += length || blocks * 16 * images
  }
  return { width, height, memory, images }
}

/** An error in the file itself. Nobody asked for a change of it, so it must not stop a build. */
const unreadable = (error: unknown): Skip =>
  new Skip(`it cannot be read: ${error instanceof Error ? error.message : String(error)}`)

/**
 * Makes a KTX2 file smaller with Zstandard. All pixels, the format and the size stay the same. A file
 * without Zstandard only gets it when an engine opens its format then. Throws a `Skip` when the original
 * should stay.
 */
export async function shrinkKtx2(input: Uint8Array, formats: readonly number[]): Promise<Uint8Array> {
  let original: Ktx2
  try {
    original = read(input)
  } catch (error) {
    throw unreadable(error)
  }
  const { format, model, packing, levels } = original
  if (packing === BASIS_LZ) throw new Skip('it is ETC1S, which is already as small as possible')
  if (packing !== NONE && packing !== ZSTANDARD)
    throw new Skip('it is packed in a way that is not known here')
  if (packing === NONE && ((format === 0 && model !== UASTC) || !formats.includes(format))) {
    throw new Skip('no engine in your package.json opens its format with Zstandard')
  }
  const packed: Level[] = []
  // One after the other, because the plugin already works on several files.
  for (const level of levels) {
    const pixels =
      packing === ZSTANDARD
        ? await unpack(level).catch((error: unknown) => Promise.reject(unreadable(error)))
        : level.data
    const data = await pack(pixels)
    // Another tool can have been better.
    const better = packing === NONE || data.length < level.data.length
    packed.push(better ? { data, length: pixels.length } : level)
  }
  // The format wants the name of the last program here, and only its settings.
  const metadata = original.metadata.filter(([key]) => !key.startsWith(WRITER))
  metadata.push([WRITER, Buffer.from('SqueezeKit\0')])
  metadata.sort(([a], [b]) => (a < b ? -1 : 1))
  const file = write(input, { ...original, metadata, levels: packed })
  if (file.length > input.length * (1 - LEAST)) throw new Skip('it cannot get much smaller')
  return file
}
