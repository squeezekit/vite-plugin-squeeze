import * as THREE from 'three'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

export default async function start({ files, WIDTH, HEIGHT, TIME, WEBGPU }) {
  const renderer = WEBGPU
    ? new (await import('three/webgpu')).WebGPURenderer()
    : new THREE.WebGLRenderer({ preserveDrawingBuffer: true })
  if (WEBGPU) await renderer.init()
  renderer.setSize(WIDTH, HEIGHT, false)
  const textures = new THREE.TextureLoader()
  const draw = (fill) => async () => {
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x334455)
    const sun = new THREE.DirectionalLight(0xffffff, 3)
    sun.position.set(2, 4, 3)
    scene.add(new THREE.HemisphereLight(0xffffff, 0x443322, 2), sun)
    const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 100)
    camera.position.set(0.3, 1.6, 4.6)
    camera.lookAt(0, 0.3, 0)
    await fill(scene)
    renderer.render(scene, camera)
    return renderer.domElement
  }
  const color = async (url) => {
    const map = await textures.loadAsync(url)
    map.colorSpace = THREE.SRGBColorSpace
    return map
  }
  // Both are the lines that people copy from examples.
  const draco = new DRACOLoader().setDecoderPath('https://www.gstatic.com/draco/versioned/decoders/1.5.7/')
  const ktx2 = new KTX2Loader()
    .setTranscoderPath('https://unpkg.com/three@0.188.0/examples/jsm/libs/basis/')
    .detectSupport(renderer)
  const loader = new GLTFLoader().setDRACOLoader(draco)
  const model = (url) => async (scene) => {
    const { scene: robot, animations } = await loader.loadAsync(url)
    scene.add(robot)
    const mixer = new THREE.AnimationMixer(robot)
    mixer.clipAction(animations[0]).play()
    mixer.setTime(TIME)
  }
  return {
    device: renderer.backend?.isWebGPUBackend ? 'WebGPU' : 'WebGL',
    scenes: {
      textures: draw(async (scene) => {
        const material = new THREE.MeshStandardMaterial({
          map: await color(files.ground),
          normalMap: await textures.loadAsync(files.bumps),
          roughness: 0.6,
        })
        const wall = new THREE.Mesh(new THREE.PlaneGeometry(5, 3), material)
        wall.position.set(0, 0.6, -0.5)
        scene.add(wall)
        for (const [i, url] of [files.ball, files.enemy].entries()) {
          const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: await color(url) }))
          sprite.position.set(i * 1.6 - 0.8, 0.5, 1)
          scene.add(sprite)
        }
      }),
      model: draw(model(files.robot)),
      draco: draw(model(files.draco)),
      ktx2: draw(async (scene) => {
        const map = await ktx2.loadAsync(files.tiles)
        scene.add(new THREE.Mesh(new THREE.PlaneGeometry(3, 3), new THREE.MeshBasicMaterial({ map })))
      }),
    },
  }
}
