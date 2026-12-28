import { open, readdir } from 'node:fs/promises'
import path from 'node:path'

/** Files that a browser cannot read without help. */
export type Decoder = 'Draco' | 'KTX2' | 'Basis' | 'Meshopt'

const EXTENSIONS: Record<string, Decoder> = {
  KHR_draco_mesh_compression: 'Draco',
  KHR_texture_basisu: 'KTX2',
  EXT_meshopt_compression: 'Meshopt',
  KHR_meshopt_compression: 'Meshopt',
}
const FILES: Record<string, Decoder> = { '.drc': 'Draco', '.ktx2': 'KTX2', '.basis': 'Basis' }
const INTERESTING = /\.(?:drc|ktx2|basis|glb|gltf|vrma?)$/i

/** The largest description of a model that is read. */
const MAX_JSON = 64 * 1024 * 1024

/** Reads only the description of a model, and not its triangles and textures. */
async function describeModel(file: string): Promise<string> {
  const handle = await open(file)
  try {
    if (/\.gltf$/i.test(file)) return await handle.readFile('utf8')
    const header = Buffer.alloc(20)
    await handle.read(header, 0, 20, 0)
    const length = Math.min(header.readUInt32LE(12), MAX_JSON)
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, 20)
    return buffer.toString('utf8', 0, bytesRead)
  } finally {
    await handle.close()
  }
}

/** The decoders that a model needs, by its description. */
export const decodersIn = (text: string): Decoder[] =>
  Object.entries(EXTENSIONS).flatMap(([name, decoder]) => (text.includes(`"${name}"`) ? decoder : []))

/** The decoders that a file needs. */
export async function decodersFor(file: string): Promise<Decoder[]> {
  if (!INTERESTING.test(file)) return []
  const simple = FILES[path.extname(file).toLowerCase()]
  if (simple) return [simple]
  // `squeeze3D()` explains what is wrong with a broken model.
  return decodersIn(await describeModel(file).catch(() => ''))
}

/** Looks at all files of a project, and returns the decoders that they need. */
export async function neededDecoders(folders: string[], skip: string[]): Promise<Set<Decoder>> {
  const needed = new Set<Decoder>()
  const skipped = new Set(skip.map((folder) => path.normalize(folder)))
  const visit = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === 'node_modules' || entry.name.startsWith('.') || skipped.has(file)) return
          await visit(file)
        } else for (const decoder of await decodersFor(file)) needed.add(decoder)
      }),
    )
  }
  // `public/` is often inside of the root.
  const [root, ...others] = folders.map((folder) => path.normalize(folder))
  const outside = others.filter((folder) => path.relative(root!, folder).startsWith('..'))
  await Promise.all([root!, ...outside].map((folder) => visit(folder)))
  return needed
}

/** The decoder that a file of an engine belongs to. Files for something else return nothing. */
export function decoderIn(url: string): { name: string; for: Decoder[] } | undefined {
  // Only for games that write such files.
  if (/draco_encoder/.test(url)) return { name: 'Draco encoder', for: [] }
  if (/draco/i.test(url)) return { name: 'Draco', for: ['Draco'] }
  if (/ktx/i.test(url)) return { name: 'KTX2', for: ['KTX2'] }
  // three.js uses the same files for both.
  if (/basis/i.test(url))
    return { name: 'Basis', for: /three|drei/.test(url) ? ['Basis', 'KTX2'] : ['Basis'] }
  if (/meshopt/i.test(url)) return { name: 'Meshopt', for: ['Meshopt'] }
  return undefined
}
