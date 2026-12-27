import sharp, { type Sharp } from 'sharp'

type Pixel = (x: number, y: number) => number[]

/** Draws an image pixel by pixel, so that the tests need no files. */
export function draw(width: number, height: number, pixel: Pixel): Sharp {
  const channels = pixel(0, 0).length as 3 | 4
  const data = new Uint8Array(width * height * channels)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * channels)
  }
  return sharp(data, { raw: { width, height, channels } })
}

/** Numbers that look random, and are the same in every run. */
const noise = (x: number, y: number): number => {
  const value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return value - Math.floor(value)
}
const soft = (x: number, y: number, scale: number): number =>
  0.5 + 0.25 * (Math.sin(x / scale + Math.cos(y / scale / 1.7) * 2) + Math.sin((x + y) / scale / 1.3))
const clamp = (value: number): number => Math.max(0, Math.min(255, Math.round(value)))

/** Soft colors with fine grain, like painted ground. */
export const ground: Pixel = (x, y) => {
  const light = soft(x, y, 23) * 120 + noise(x, y) * 30
  return [clamp(light + 70), clamp(light + 40), clamp(light)]
}

/** A round sprite with a soft edge. The transparent pixels keep their color. */
export const sprite =
  (size: number): Pixel =>
  (x, y) => {
    const distance = Math.hypot(x - size / 2, y - size / 2) / (size / 2)
    const alpha = clamp((1 - distance) * 8 * 255)
    return [clamp(220 + noise(x, y) * 30), clamp(90 + soft(x, y, 11) * 80), 60, alpha]
  }

/** Arrows that point out of a wavy surface. */
export const normals: Pixel = (x, y) => {
  const [a, b] = [Math.sin(x / 7) * 0.5 + (noise(x, y) - 0.5) * 0.1, Math.cos(y / 9) * 0.5]
  const length = Math.hypot(a, b, 1)
  return [a / length, b / length, 1 / length].map((value) => clamp((value * 0.5 + 0.5) * 255))
}

/** A blue sky with clouds. It is as blue as a normal map. */
export const sky: Pixel = (x, y) => {
  const cloud = Math.max(0, soft(x, y, 31) - 0.55) * 300 + noise(x, y) * 8
  return [clamp(110 + cloud + y / 8), clamp(170 + cloud), clamp(245 + cloud)]
}

export const png = (width: number, height: number, pixel: Pixel): Promise<Buffer> =>
  draw(width, height, pixel).png().toBuffer()
