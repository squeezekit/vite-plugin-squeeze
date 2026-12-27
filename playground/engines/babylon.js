import * as BABYLON from '@babylonjs/core'
import '@babylonjs/loaders/glTF'

export default async function start({ files, WIDTH, HEIGHT, TIME, WEBGPU, wait }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  const engine = WEBGPU
    ? new BABYLON.WebGPUEngine(canvas, { stencil: true })
    : new BABYLON.Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true })
  if (WEBGPU) await engine.initAsync()
  const { Color3, Vector3 } = BABYLON
  const draw = (fill) => async () => {
    const scene = new BABYLON.Scene(engine)
    scene.clearColor = new BABYLON.Color4(0.2, 0.27, 0.33, 1)
    const camera = new BABYLON.FreeCamera('camera', new Vector3(-0.3, 1.6, -4.6), scene)
    camera.setTarget(new Vector3(0, 0.3, 0))
    camera.fov = Math.PI / 4
    new BABYLON.HemisphericLight('sky', new Vector3(0, 1, 0), scene).intensity = 1
    new BABYLON.DirectionalLight('sun', new Vector3(-2, -4, 3), scene).intensity = 2
    const pose = await fill(scene)
    await scene.whenReadyAsync()
    await wait(300)
    pose?.()
    engine.beginFrame()
    scene.render()
    engine.endFrame()
    setTimeout(() => scene.dispose(), 0)
    return canvas
  }
  const model = (url) => async (scene) => {
    const { animationGroups } = await BABYLON.ImportMeshAsync(url, scene)
    const [animation] = animationGroups
    animation.start(true)
    animation.pause()
    return () => animation.goToFrame(TIME * 60)
  }
  const plane = (scene, size, position, settings) => {
    const mesh = BABYLON.MeshBuilder.CreatePlane('plane', size, scene)
    mesh.position = position
    mesh.material = Object.assign(new BABYLON.StandardMaterial('material', scene), settings)
  }
  return {
    device: engine.isWebGPU ? 'WebGPU' : 'WebGL',
    scenes: {
      textures: draw((scene) => {
        const texture = (url) => Object.assign(new BABYLON.Texture(url, scene), { hasAlpha: true })
        plane(scene, { width: 5, height: 3 }, new Vector3(0, 0.6, 0.5), {
          diffuseTexture: new BABYLON.Texture(files.ground, scene),
          bumpTexture: new BABYLON.Texture(files.bumps, scene),
        })
        for (const [i, url] of [files.ball, files.enemy].entries()) {
          plane(scene, { size: 1 }, new Vector3(i * 1.6 - 0.8, 0.5, -1), {
            diffuseTexture: texture(url),
            useAlphaFromDiffuseTexture: true,
            specularColor: Color3.Black(),
          })
        }
      }),
      model: draw(model(files.robot)),
      draco: draw(model(files.draco)),
      ktx2: draw((scene) =>
        plane(scene, { size: 3 }, Vector3.Zero(), {
          emissiveTexture: new BABYLON.Texture(files.tiles, scene),
          disableLighting: true,
        }),
      ),
    },
  }
}
