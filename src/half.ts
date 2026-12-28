import type { Size, TextureKind } from '@squeezekit/core/textures'
import sharp from 'sharp'

/** Why a file gets no version for small screens. */
export class Skip extends Error {}

/** An odd side is rounded up. Its last pixels then stand for two, so the picture is not stretched. */
export const halfOf = ({ width, height }: Size): Size => ({
  width: Math.ceil(width / 2),
  height: Math.ceil(height / 2),
})

/**
 * Mixes blocks of 2 x 2 pixels, like a graphics card that shows a texture at half of its size.
 * sharp also looks at the pixels around a block, and in a sprite sheet these are other sprites.
 */
export async function halve(input: Uint8Array, kind: TextureKind): Promise<Uint8Array> {
  const { data, info } = await sharp(input, { ignoreIcc: true, limitInputPixels: false })
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true })
  const { width, height, channels } = info
  const size = halfOf(info)
  const output = Buffer.alloc(size.width * size.height * channels)
  // Transparent pixels are often black, and would make the edges of a sprite dark.
  const opacity = kind === 'color' && channels % 2 === 0 ? channels - 1 : undefined
  for (let y = 0; y < size.height; y++) {
    const top = y * 2 * width
    const bottom = Math.min(y * 2 + 1, height - 1) * width
    for (let x = 0; x < size.width; x++) {
      const left = x * 2
      const right = Math.min(left + 1, width - 1)
      const a = (top + left) * channels
      const b = (top + right) * channels
      const c = (bottom + left) * channels
      const d = (bottom + right) * channels
      const target = (y * size.width + x) * channels
      let [ofA, ofB, ofC, ofD] = [1, 1, 1, 1]
      if (opacity !== undefined) {
        ofA = data[a + opacity]!
        ofB = data[b + opacity]!
        ofC = data[c + opacity]!
        ofD = data[d + opacity]!
      }
      const sum = ofA + ofB + ofC + ofD
      for (let i = 0; i < channels; i++) {
        const [one, two, three, four] = [data[a + i]!, data[b + i]!, data[c + i]!, data[d + i]!]
        output[target + i] = Math.round(
          i === opacity || sum === 0
            ? (one + two + three + four) / 4
            : (one * ofA + two * ofB + three * ofC + four * ofD) / sum,
        )
      }
    }
  }
  return sharp(output, { raw: { ...size, channels } })
    .png({ compressionLevel: 1 })
    .toBuffer()
}
