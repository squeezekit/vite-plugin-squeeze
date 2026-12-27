import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { babylonKtx2, packageDir, versionOf } from '@squeezekit/vite-plugin-squeeze-3d/tools'

/** Where a file from another server is on this computer. */
export type Local =
  | { type: 'file'; file: string }
  /** Loaders add the names of the files to the URL, so all of them stay together. */
  | { type: 'folder'; name: string; files: string[] }
  /** Nobody needs the file, for example a version for browsers without WebAssembly. */
  | { type: 'nothing' }

/** A copy of the Draco decoder, for engines that do not bring one along. */
const DRACO = fileURLToPath(new URL('../draco', import.meta.url))

/** Files of the CDN of Babylon.js, and where `@babylonjs/core` has them. */
const BABYLON: Record<string, string> = {
  'basisTranscoder/1/basis_transcoder.js': 'Basis/basis_transcoder.js',
  'basisTranscoder/1/basis_transcoder.wasm': 'Basis/basis_transcoder.wasm',
  'draco_decoder_gltf.wasm': 'Draco/draco_decoder_gltf.wasm',
  'draco_encoder.wasm': 'Draco/draco_encoder.wasm',
  'draco_encoder_wasm_wrapper.js': 'Draco/draco_encoder_wasm_wrapper.js',
  'draco_wasm_wrapper_gltf.js': 'Draco/draco_wasm_wrapper_gltf.js',
  'glslang/glslang.js': 'glslang/glslang.js',
  'glslang/glslang.wasm': 'glslang/glslang.wasm',
  'meshopt_decoder.js': 'meshopt/meshopt_decoder.js',
  'twgsl/twgsl.js': 'twgsl/twgsl.js',
  'twgsl/twgsl.wasm': 'twgsl/twgsl.wasm',
}
/** Only for browsers without WebAssembly. */
const WITHOUT_WASM = new Set(['draco_decoder_gltf.js', 'draco_encoder.js'])

const MAX_FOLDER_FILES = 40

function findPackage(name: string, root: string): string | undefined {
  try {
    return packageDir(name, root)
  } catch {
    return undefined
  }
}

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile()
const asFile = (file: string): Local | undefined => (isFile(file) ? { type: 'file', file } : undefined)

function asFolder(dir: string, name: string): Local | undefined {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return undefined
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !/\.(?:md|map|d\.[cm]?ts)$|^LICENSE/i.test(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .toSorted()
  return files.length > 0 && files.length <= MAX_FOLDER_FILES ? { type: 'folder', name, files } : undefined
}

/** `8` and `8.24` fit to 8.24.0, and so does no version at all. */
function fits(wanted: string | undefined, installed: string): boolean {
  if (!wanted || wanted === 'latest') return true
  const version = wanted.replace(/^[v^~]+/, '')
  return installed === version || installed.startsWith(`${version}.`)
}

/**
 * A script that imports others would not find them in another folder. Decoders ask for modules of
 * Node.js, but not in a browser.
 */
const standsAlone = (file: string): boolean =>
  !/\.[cm]?js$/.test(file) ||
  !/\b(?:import|export)\b[^;'"]*['"]\.|\brequire\(\s*['"]\./.test(readFileSync(file, 'utf8'))

/**
 * Finds the file or folder that a URL of a CDN stands for: in the packages of the project, or
 * among the files of this plugin.
 */
export function localFile(url: string, root: string): Local | undefined {
  const babylon = /^https:\/\/(?:cdn|preview)\.babylonjs\.com\/(?:v[\d.]+\/)?(.+)$/.exec(url)?.[1]
  if (babylon) {
    if (WITHOUT_WASM.has(babylon)) return { type: 'nothing' }
    if (babylon === 'babylon.ktx2Decoder.js') return asFile(babylonKtx2().jsDecoderModule)
    const core = BABYLON[babylon] && findPackage('@babylonjs/core', root)
    return core ? asFile(path.join(core, 'assets', BABYLON[babylon]!)) : undefined
  }

  const draco =
    /^https:\/\/www\.gstatic\.com\/draco\/(?:versioned\/decoders\/[\d.]+|v1\/decoders)\/(gltf\/)?([\w.]*)$/.exec(
      url,
    )
  const basis = /^https:\/\/cdn\.jsdelivr\.net\/gh\/pmndrs\/drei-assets(?:@[^/]+)?\/basis\/$/.test(url)
  if (draco || basis) {
    // Only the loaders of three.js use a folder.
    const three = findPackage('three', root)
    const libs = three && path.join(three, 'examples/jsm/libs')
    if (basis) return libs ? asFolder(path.join(libs, 'basis'), 'basis') : undefined
    const [, gltf = '', name] = draco!
    if (!name) return libs ? asFolder(path.join(libs, 'draco', gltf), 'draco') : undefined
    return asFile(path.join(DRACO, name)) ?? (libs ? asFile(path.join(libs, 'draco', gltf, name)) : undefined)
  }

  const [, name, version, rest] =
    /^https:\/\/(?:cdn\.jsdelivr\.net\/npm|unpkg\.com)\/((?:@[\w.-]+\/)?[\w.-]+)(?:@([^/]+))?\/([^?#+]+)$/.exec(
      url,
    ) ?? []
  const dir = name && findPackage(name, root)
  if (!dir || !rest) return undefined
  // The decoders of three.js do not depend on its version.
  const decoder = name === 'three' && rest.startsWith('examples/jsm/libs/')
  if (!decoder && !fits(version, versionOf(dir))) return undefined
  const target = path.join(dir, rest)
  if (!target.startsWith(dir)) return undefined
  if (rest.endsWith('/')) return asFolder(target, path.basename(target))
  return isFile(target) && standsAlone(target) ? { type: 'file', file: target } : undefined
}
