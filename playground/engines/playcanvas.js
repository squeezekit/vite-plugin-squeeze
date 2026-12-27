import * as pc from 'playcanvas'

export default async function start({ files, WIDTH, HEIGHT, TIME, WEBGPU, wait }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
  const settings = { antialias: false, preserveDrawingBuffer: true }
  const app = new pc.Application(canvas, {
    graphicsDeviceOptions: settings,
    // PlayCanvas can only create a device for WebGPU before the application.
    ...(WEBGPU
      ? { graphicsDevice: await pc.createGraphicsDevice(canvas, { ...settings, deviceTypes: ['webgpu'] }) }
      : {}),
  })
  pc.dracoInitialize({
    jsUrl: 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_wasm_wrapper.js',
    wasmUrl: 'https://www.gstatic.com/draco/versioned/decoders/1.5.7/draco_decoder.wasm',
    lazyInit: true,
  })
  app.scene.ambientLight = new pc.Color(0.5, 0.5, 0.5)
  app.setCanvasResolution(pc.RESOLUTION_FIXED, WIDTH, HEIGHT)
  app.start()
  const camera = new pc.Entity()
  camera.addComponent('camera', { clearColor: new pc.Color(0.2, 0.27, 0.33), fov: 45 })
  camera.setPosition(0.3, 1.6, 4.6)
  camera.lookAt(0, 0.3, 0)
  const sun = new pc.Entity()
  sun.addComponent('light', { type: 'directional', intensity: 1.5 })
  sun.setEulerAngles(40, 30, 0)
  app.root.addChild(camera)
  app.root.addChild(sun)

  const load = (url, type, data) =>
    new Promise((done, fail) => {
      const asset = new pc.Asset(url, type, { url }, data)
      asset.once('load', () => done(asset.resource))
      asset.once('error', (error) => fail(new Error(error)))
      app.assets.add(asset)
      app.assets.load(asset)
    })
  const draw = (fill) => async () => {
    const root = new pc.Entity()
    app.root.addChild(root)
    await fill(root)
    await wait(300)
    await new Promise((done) => app.once('frameend', () => app.once('frameend', done)))
    const picture = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
    picture.getContext('2d').drawImage(canvas, 0, 0)
    root.destroy()
    return picture
  }
  const model = (url) => async (root) => {
    const container = await load(url, 'container')
    const entity = container.instantiateRenderEntity()
    root.addChild(entity)
    entity.addComponent('anim', { activate: true, speed: 1 })
    entity.anim.assignAnimation('Idle', container.animations[0].resource)
    entity.anim.update(TIME)
    entity.anim.playing = false
  }
  const plane = (root, [width, height], [x, y, z], settings) => {
    const entity = new pc.Entity()
    const material = Object.assign(new pc.StandardMaterial(), settings)
    material.update()
    entity.addComponent('render', { type: 'plane', material })
    entity.setLocalScale(width, 1, height)
    entity.setEulerAngles(90, 0, 0)
    entity.setPosition(x, y, z)
    root.addChild(entity)
  }
  return {
    device: app.graphicsDevice.isWebGPU ? 'WebGPU' : 'WebGL',
    scenes: {
      textures: draw(async (root) => {
        plane(root, [5, 3], [0, 0.6, -0.5], {
          diffuseMap: await load(files.ground, 'texture', { srgb: true }),
          normalMap: await load(files.bumps, 'texture'),
        })
        for (const [i, url] of [files.ball, files.enemy].entries()) {
          const map = await load(url, 'texture', { srgb: true })
          plane(root, [1, 1], [i * 1.6 - 0.8, 0.5, 1], {
            emissiveMap: map,
            emissive: pc.Color.WHITE,
            diffuse: pc.Color.BLACK,
            opacityMap: map,
            opacityMapChannel: 'a',
            blendType: pc.BLEND_NORMAL,
          })
        }
      }),
      model: draw(model(files.robot)),
      draco: draw(model(files.draco)),
    },
  }
}
