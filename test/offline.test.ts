import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { babylonKtx2 } from '@squeezekit/vite-plugin-squeeze-3d/tools'
import { describe, expect, it } from 'vite-plus/test'
import { localFile } from '../src/local-files.ts'
import { fixture, page, type Files } from './helpers.ts'

const root = path.join(import.meta.dirname, '..')
const local = (url: string): string | string[] | undefined => {
  const found = localFile(url, root)
  if (!found || found.type === 'nothing') return found?.type
  const files = found.type === 'file' ? [found.file] : found.files
  for (const file of files) expect(existsSync(file)).toBe(true)
  const names = files.map((file) =>
    path.relative(root, file).replaceAll('\\', '/').replace('node_modules/', ''),
  )
  return found.type === 'file' ? names[0] : names
}

/** A GLB file that only has a description. */
function model(extensionsUsed: string[], padding = 0): Buffer {
  const text = JSON.stringify({ asset: { version: '2.0' }, extensionsUsed, extras: 'x'.repeat(padding) })
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4))
  const header = Buffer.alloc(20)
  header.write('glTF', 'latin1')
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(20 + json.length, 8)
  header.writeUInt32LE(json.length, 12)
  header.write('JSON', 16, 'latin1')
  return Buffer.concat([header, json])
}

describe('localFile', () => {
  it.each([
    [
      'https://cdn.babylonjs.com/draco_wasm_wrapper_gltf.js',
      '@babylonjs/core/assets/Draco/draco_wasm_wrapper_gltf.js',
    ],
    [
      'https://cdn.babylonjs.com/v9.40.0/meshopt_decoder.js',
      '@babylonjs/core/assets/meshopt/meshopt_decoder.js',
    ],
    ['https://cdn.babylonjs.com/twgsl/twgsl.wasm', '@babylonjs/core/assets/twgsl/twgsl.wasm'],
    ['https://cdn.babylonjs.com/draco_decoder_gltf.js', 'nothing'],
    ['https://cdn.babylonjs.com/havok/HavokPhysics.wasm', undefined],
    [
      'https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_wasm_wrapper.js',
      'draco/draco_wasm_wrapper.js',
    ],
    ['https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_decoder.wasm', 'draco/draco_decoder.wasm'],
    ['https://unpkg.com/three@0.188.0/build/three.module.min.js', undefined],
    ['https://unpkg.com/pixi.js@8/transcoders/ktx/libktx.wasm', 'pixi.js/transcoders/ktx/libktx.wasm'],
    ['https://unpkg.com/pixi.js@7.4.0/transcoders/ktx/libktx.wasm', undefined],
    [
      'https://cdn.jsdelivr.net/npm/pixi.js/transcoders/ktx/libktx.wasm',
      'pixi.js/transcoders/ktx/libktx.wasm',
    ],
    ['https://cdn.jsdelivr.net/npm/pixi.js/../../package.json', undefined],
    ['https://cdn.jsdelivr.net/npm/not-installed@1/a.js', undefined],
    ['https://example.com/three/a.js', undefined],
  ])('%s', (url, expected) => {
    expect(local(url)).toBe(expected)
  })

  it('finds folders for the loaders of three.js', () => {
    const draco = local('https://www.gstatic.com/draco/versioned/decoders/1.5.6/') as string[]
    expect(draco.map((file) => path.basename(file))).toEqual([
      'draco_decoder.js',
      'draco_decoder.wasm',
      'draco_wasm_wrapper.js',
    ])
    expect(local('https://www.gstatic.com/draco/v1/decoders/')).toEqual(draco)
    const basis = ['basis_transcoder.js', 'basis_transcoder.wasm']
    const wanted = basis.map((name) => `three/examples/jsm/libs/basis/${name}`)
    // Decoders of three.js do not depend on its version.
    expect(local('https://unpkg.com/three@0.150.0/examples/jsm/libs/basis/')).toEqual(wanted)
    expect(local('https://cdn.jsdelivr.net/gh/pmndrs/drei-assets@master/basis/')).toEqual(wanted)
  })

  it('has the same Draco files as three.js', async () => {
    for (const name of ['draco_decoder.wasm', 'draco_wasm_wrapper.js']) {
      const [own, original] = await Promise.all(
        ['draco', 'node_modules/three/examples/jsm/libs/draco'].map((dir) =>
          readFile(path.join(root, dir, name)),
        ),
      )
      expect(own!.equals(original!)).toBe(true)
    }
  })

  it('has all files that Babylon.js needs for KTX2', () => {
    const files = Object.values(babylonKtx2())
    for (const file of files) expect(existsSync(file)).toBe(true)
    expect(files.length).toBeGreaterThan(9)
  })
})

describe('offline', () => {
  const packages = (names: string[]): string =>
    JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, '*'])) })

  it('puts the decoders of Babylon.js into the build', async () => {
    const { build, messages } = await fixture(
      {
        'package.json': packages(['@babylonjs/core']),
        'main.js': `
        import { DracoDecoder } from '@babylonjs/core/Meshes/Compression/dracoDecoder'
        import { KhronosTextureContainer2 } from '@babylonjs/core/Misc/khronosTextureContainer2'
        import '@babylonjs/core/Engines/webgpuEngine'
        console.log(DracoDecoder, KhronosTextureContainer2)`,
      },
      { offline: 'all' },
    )
    const { files, scripts } = await build()
    const code = await scripts()
    expect(code).not.toContain('babylon.ktx2Decoder.js"')
    expect(code).not.toMatch(/_DefaultCdnUrl\}?\/(?:draco|glslang|twgsl)/)
    expect(code).toMatch(/wasmZSTDDecoder: ?new URL/)
    for (const name of [
      'draco_decoder_gltf',
      'draco_wasm_wrapper_gltf',
      'babylon.ktx2Decoder',
      'zstddec',
      'glslang',
      'twgsl',
    ]) {
      expect([name, files.some((file) => file.startsWith(`assets/${name}-`))]).toEqual([name, true])
    }
    expect(messages.join('\n')).toMatch(/Babylon\.js 9\.[\d.]+, /)
  })

  it('puts the decoders of PixiJS into the build', async () => {
    const { build } = await fixture(
      {
        'package.json': packages(['pixi.js', '@pixi/3d']),
        'main.js': `import 'pixi.js/ktx2'; import 'pixi.js/basis'; import { Model3D } from '@pixi/3d'; console.log(Model3D)`,
      },
      { offline: 'all' },
    )
    const { files, scripts } = await build()
    expect(await scripts()).not.toMatch(/https:\/\/(?:cdn\.jsdelivr\.net|www\.gstatic\.com)\//)
    for (const name of ['libktx', 'basis_transcoder', 'draco_decoder']) {
      expect([name, files.some((file) => file.includes(`${name}-`))]).toEqual([name, true])
    }
  })

  it('leaves decoders out that no file of the project needs', async () => {
    const main = `import 'pixi.js/ktx2'; import { Model3D } from '@pixi/3d'; console.log(Model3D)`
    const files = { 'package.json': packages(['pixi.js', '@pixi/3d']), 'main.js': main }
    const names = async (more: Files): Promise<[string[], string]> => {
      const { build, messages } = await fixture({ ...files, ...more }, { models: false })
      const { files: all } = await build()
      const found = all.filter((name) => name.endsWith('.wasm')).map((name) => /\/(\w+)-/.exec(name)![1]!)
      return [found.toSorted(), messages.join('\n')]
    }
    const [none, text] = await names({})
    expect(none).toEqual([])
    expect(text).toContain(
      'Left out         decoders that no file needs: Draco, KTX2. "offline": "all" adds them',
    )
    expect(text).not.toContain('Other servers')

    expect((await names({ 'public/sky.ktx2': 'x' }))[0]).toEqual(['libktx'])
    expect((await names({ 'models/deep/a.glb': model(['KHR_draco_mesh_compression']) }))[0]).toEqual([
      'draco_decoder',
    ])
    // An avatar is a `.glb` file with another name.
    expect((await names({ 'public/hero.vrm': model(['KHR_draco_mesh_compression']) }))[0]).toEqual([
      'draco_decoder',
    ])
    const gltf = JSON.stringify({ asset: { version: '2.0' }, extensionsUsed: ['KHR_texture_basisu'] })
    expect((await names({ 'public/a.gltf': gltf }))[0]).toEqual(['libktx'])
    // Old builds and packages do not count.
    expect((await names({ 'dist/old.ktx2': 'x', 'node_modules/a/b.ktx2': 'x' }))[0]).toEqual([])
  })

  it('warns when a file in a package needs a decoder that is left out', async () => {
    const { build, messages } = await fixture(
      {
        'package.json': packages(['@pixi/3d']),
        'main.js': `import { Model3D } from '@pixi/3d'; import url from './node_modules/a/b.glb?url'; console.log(Model3D, url)`,
        'node_modules/a/b.glb': model(['KHR_draco_mesh_compression'], 5000),
      },
      { models: false },
    )
    await build()
    expect(messages.join('\n')).toContain(
      'A file in a package needs the Draco decoder. Set "offline" to "all"',
    )
  })

  it.each(['/', './', '/game/'])('replaces folders with base "%s"', async (base) => {
    const { build } = await fixture({
      'main.js': `
        import { loader } from './loader.js'
        loader.setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')`,
      'loader.js': `export const loader = { setDecoderPath: (path) => console.log(path + 'draco_decoder.wasm') }
        loader.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/")`,
    })
    const { files, scripts } = await build({ base })
    const folder = files.filter((name) => /^assets\/draco-[\da-f]{8}\//.test(name))
    expect(folder.map((name) => path.posix.basename(name)).toSorted()).toEqual([
      'draco_decoder.js',
      'draco_decoder.wasm',
      'draco_wasm_wrapper.js',
    ])
    const code = await scripts()
    expect(code).not.toContain('gstatic')
    // With an absolute base, Vite writes a path, and a path alone is no base for a URL.
    expect(code).toMatch(
      /new URL\([`'"]\.[`'"], ?new URL\(.*draco-[\da-f]{8}\/[\w.]+[`'"].*, ?location\.href\)/,
    )
  })

  it('leaves imports, keys, comments and unknown URLs alone, and reports them', async () => {
    const { build, messages } = await fixture(
      {
        'index.html': page('/main.js', '<script src="https://code.jquery.com/jquery-4.0.0.min.js"></script>'),
        'main.js': `
          // https://unpkg.com/comment@1/a.js
          import data from './data.js'
          import('https://esm.sh/canvas-confetti@1')
          console.log(data, { 'https://unpkg.com/three@0.188.0/': 1 })
          fetch('https://api.example.com/scores')`,
        'data.js': `export default 'https://unpkg.com/unknown-package@1/a.bin'`,
      },
      { images: false },
    )
    const { scripts } = await build()
    expect(await scripts()).toContain('https://unpkg.com/unknown-package@1/a.bin')
    const text = messages.join('\n')
    expect(text).toContain('Other servers    3 files can come from the internet')
    expect(text).toContain('https://unpkg.com/unknown-package@1/a.bin  (data.js)')
    expect(text).toContain('https://esm.sh/canvas-confetti@1  (main.js)')
    expect(text).toContain('https://code.jquery.com/jquery-4.0.0.min.js  (index.html)')
    expect(text).not.toMatch(/api\.example|comment@1/)
  })

  it('can be turned off', async () => {
    const { build, messages } = await fixture(
      { 'main.js': `console.log('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')` },
      { offline: false },
    )
    expect((await build()).files.some((name) => name.includes('draco'))).toBe(false)
    expect(messages.join('\n')).toContain('www.gstatic.com/draco')
  })
})
