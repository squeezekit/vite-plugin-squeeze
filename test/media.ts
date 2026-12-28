import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { ground, png } from './drawing.ts'

const RATE = 44_100

/** A WAV file with two channels that sound a little different. */
export function wav(seconds: number): Buffer {
  const frames = Math.round(seconds * RATE)
  const file = Buffer.alloc(44 + frames * 4)
  file.write('RIFF', 0)
  file.writeUInt32LE(36 + frames * 4, 4)
  file.write('WAVEfmt ', 8)
  file.writeUInt32LE(16, 16)
  file.writeUInt16LE(1, 20)
  file.writeUInt16LE(2, 22)
  file.writeUInt32LE(RATE, 24)
  file.writeUInt32LE(RATE * 4, 28)
  file.writeUInt16LE(4, 32)
  file.writeUInt16LE(16, 34)
  file.write('data', 36)
  file.writeUInt32LE(frames * 4, 40)
  for (let i = 0; i < frames; i++) {
    const wave = (shift: number): number => 9000 * Math.sin((2 * Math.PI * 330 * i) / RATE + shift)
    file.writeInt16LE(Math.round(wave(0)), 44 + i * 4)
    file.writeInt16LE(Math.round(wave(0.5)), 46 + i * 4)
  }
  return file
}

/** A video with soft colors and a tone. It is larger than it has to be. */
export function video(width: number, height: number): Buffer {
  const picture = `gradients=speed=0.05:seed=3:n=6:type=spiral:size=${width}x${height}:rate=30`
  const inputs = ['-f', 'lavfi', '-i', picture, '-f', 'lavfi', '-i', 'sine=frequency=440']
  const encode = ['-c:v', 'libx264', '-crf', '4', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']
  const output = ['-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov', 'pipe:1']
  return execFileSync('ffmpeg', [...['-v', 'error', ...inputs, '-t', '1'], ...encode, ...output], {
    maxBuffer: 1e8,
  })
}

/** Gaussian splats in a row, as most programs write them. */
export function splats(count: number): Buffer {
  const names = ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2', 'opacity']
  names.push('scale_0', 'scale_1', 'scale_2', 'rot_0', 'rot_1', 'rot_2', 'rot_3')
  const header = [
    'ply',
    'format binary_little_endian 1.0',
    `element vertex ${count}`,
    ...names.map((name) => `property float ${name}`),
    'end_header\n',
  ].join('\n')
  const rows = Array.from({ length: count }, (_, i) => [i, 0, 0, i % 2, 0, 1, 3, -1, -2, -1, 1, 0, 0, 0])
  return Buffer.concat([Buffer.from(header), Buffer.from(new Float32Array(rows.flat()).buffer)])
}

/** A triangle with a texture. */
export async function triangle(): Promise<Buffer> {
  const image = await png(256, 256, ground)
  const points = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer)
  const uvs = Buffer.from(new Float32Array([0, 0, 1, 0, 0, 1]).buffer)
  const data = Buffer.concat([points, uvs, image, Buffer.alloc((4 - (image.length % 4)) % 4)])
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'Triangle' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] },
      { bufferView: 1, componentType: 5126, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 24 },
      { buffer: 0, byteOffset: 60, byteLength: image.length },
    ],
    buffers: [{ byteLength: data.length }],
  })
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4))
  const numbers = (...values: number[]): Buffer => Buffer.from(new Uint32Array(values).buffer)
  return Buffer.concat([
    numbers(0x46546c67, 2, 28 + text.length + data.length, text.length, 0x4e4f534a),
    text,
    numbers(data.length, 0x004e4942),
    data,
  ])
}

export const font = readFileSync(
  path.join(
    import.meta.dirname,
    '../node_modules/@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2',
  ),
)
