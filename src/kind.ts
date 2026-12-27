import path from 'node:path'
import sharp from 'sharp'

/** Words in the names of textures that contain numbers. In the wrong case, a file is only larger. */
const DATA = new Set(
  (
    'ao occlusion ambientocclusion rough roughness gloss glossiness metal metallic metalness metalnes ' +
    'orm arm rma mra height heightmap displacement disp bump mask masks opacity alpha splat splatmap ' +
    'lut noise flow flowmap sdf msdf mtsdf depth thickness transmission clearcoat anisotropy curvature specular'
  ).split(' '),
)
const NORMAL = new Set(['normal', 'normals', 'normalmap', 'nor', 'nrm', 'norm'])

/** `Rock_AmbientOcclusion2.png` -> `rock`, `ambient`, `occlusion` */
const wordsIn = (file: string): string[] =>
  path
    .parse(file)
    .name.replaceAll(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z\d]+/)
    .map((word) => word.replace(/\d+$/, ''))
    .filter(Boolean)

/** Large textures are checked at a smaller size. */
const SAMPLE = 256

/**
 * Each pixel of a normal map is an arrow with the length 1, stored as a color. On average, the
 * arrows point straight out of the surface. Pictures do not look like that.
 */
async function looksLikeNormals(input: Uint8Array, strict: boolean): Promise<boolean> {
  const { data, info } = await sharp(input, { ignoreIcc: true, limitInputPixels: false })
    .toColourspace('srgb')
    .removeAlpha()
    .resize({ width: SAMPLE, height: SAMPLE, fit: 'inside', withoutEnlargement: true, kernel: 'nearest' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  if (info.channels < 3) return false
  const pixels = data.length / info.channels
  let [good, sumX, sumY] = [0, 0, 0]
  for (let i = 0; i < data.length; i += info.channels) {
    const [x, y, z] = [data[i]!, data[i + 1]!, data[i + 2]!].map((value) => value / 127.5 - 1) as [
      number,
      number,
      number,
    ]
    if (z > 0 && Math.abs(Math.hypot(x, y, z) - 1) < (strict ? 0.1 : 0.2)) good++
    sumX += x
    sumY += y
  }
  const lean = Math.max(Math.abs(sumX), Math.abs(sumY)) / pixels
  return strict ? good > pixels * 0.95 && lean < 0.12 : good > pixels * 0.6 && lean < 0.35
}

/**
 * Whether a texture contains numbers for a shader, and not colors for people. A lossy format would
 * change how light falls on a surface, or where a mask ends.
 */
export async function isData(file: string, input: Uint8Array): Promise<boolean> {
  const words = wordsIn(file)
  // `button-normal.png` is often a button that nobody presses, so the name is not enough.
  if (words.some((word) => DATA.has(word))) return true
  return looksLikeNormals(input, !words.some((word) => NORMAL.has(word)))
}
