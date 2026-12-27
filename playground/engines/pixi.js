import { Application, Assets, Sprite, TilingSprite } from 'pixi.js'
import 'pixi.js/ktx2'

export default async function start({ files, WIDTH, HEIGHT, WEBGPU, wait }) {
  const app = new Application()
  await app.init({
    width: WIDTH,
    height: HEIGHT,
    background: '#334455',
    preserveDrawingBuffer: true,
    autoStart: false,
    preference: WEBGPU ? 'webgpu' : 'webgl',
  })
  const draw = (fill) => async () => {
    await fill()
    app.render()
    await wait(100)
    app.render()
    const picture = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT })
    picture.getContext('2d').drawImage(app.canvas, 0, 0)
    app.stage.removeChildren()
    return picture
  }
  return {
    device: app.renderer.name === 'webgpu' ? 'WebGPU' : 'WebGL',
    scenes: {
      textures: draw(async () => {
        const texture = await Assets.load(files.ground)
        app.stage.addChild(new TilingSprite({ texture, width: WIDTH, height: HEIGHT, tileScale: 0.5 }))
        for (const [i, url] of [files.ball, files.enemy].entries()) {
          const sprite = new Sprite(await Assets.load(url))
          sprite.position.set(40 + i * 200, 50)
          app.stage.addChild(sprite)
        }
      }),
      ktx2: draw(async () => {
        app.stage.addChild(new Sprite(await Assets.load(files.tiles)))
      }),
    },
  }
}
