// Draws the files of the small game. They need the source of `squeeze3D()` next to this folder.
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { ground, normals, png, sprite } from '../test/drawing.ts'

const root = import.meta.dirname
const models = realpathSync(path.join(root, '../node_modules/@squeezekit/vite-plugin-squeeze-3d'))
const from3D = (name) => import(pathToFileURL(path.join(models, name)))
/** Not through `require.resolve()`, which would load a second copy of glTF Transform. */
const fromPackage = (name) => from3D(`node_modules/${name}`)

async function write(name, content) {
  const file = path.join(root, name)
  if (existsSync(file)) return
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, await content())
}

export async function drawFiles() {
  await write('assets/ground.png', () => png(512, 512, ground))
  await write('assets/bumps.png', () => png(512, 512, normals))
  await write('assets/ball.png', () => png(256, 256, sprite(256)))
  await write('public/enemy.png', () => png(200, 200, sprite(200)))

  const { drawModel, createIo, glb } = await from3D('test/drawing.ts')
  await write('assets/robot.glb', () => glb(drawModel({ size: 256, detail: 48 })))
  await write('assets/robot-draco.glb', async () => {
    const { draco } = await fromPackage('@gltf-transform/functions/dist/index.js')
    const { default: draco3d } = await fromPackage('draco3d/draco3d.js')
    const io = (await createIo()).registerDependencies({
      'draco3d.encoder': await draco3d.createEncoderModule(),
      'draco3d.decoder': await draco3d.createDecoderModule(),
    })
    const model = await drawModel({ size: 256, detail: 48 })
    await model.transform(draco())
    return Buffer.from(await io.writeBinary(model))
  })
  await write('assets/tiles.ktx2', async () => {
    const { Ktx2Encoder } = await from3D('src/ktx2.ts')
    const { default: sharp } = await import('sharp')
    const encoder = new Ktx2Encoder()
    const pixels = await sharp(await png(256, 256, ground))
      .ensureAlpha()
      .raw()
      .toBuffer()
    const file = await encoder.encode({ pixels, width: 256, height: 256, codec: 'etc1s', use: 'color' })
    await encoder.close()
    return file
  })
}
