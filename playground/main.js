// A small game. It loads its files in all the ways that games use, and draws one picture for each scene.
import ball from './assets/ball.png'
import draco from './assets/robot-draco.glb?url'
import ground from './assets/ground.png?url'
import tiles from './assets/tiles.ktx2?url'
import start from 'virtual-engine'

const [WIDTH, HEIGHT] = [480, 320]
const { default: robot } = Object.values(
  import.meta.glob('./assets/robot.glb', { query: '?url', eager: true }),
)[0]
const files = {
  ball,
  ground,
  tiles,
  robot,
  draco,
  bumps: new URL('./assets/bumps.png', import.meta.url).href,
  enemy: `${import.meta.env.BASE_URL}enemy.png`,
}
const wait = (ms) => new Promise((done) => setTimeout(done, ms))
const errors = []
addEventListener('securitypolicyviolation', ({ blockedURI }) => errors.push(`blocked: ${blockedURI}`))
addEventListener('unhandledrejection', ({ reason }) => errors.push(String(reason)))
const { error } = console
console.error = (...args) => {
  errors.push(args.join(' '))
  error(...args)
}

const pictures = {}
let device
try {
  const game = await start({ files, WIDTH, HEIGHT, TIME: 0.7, WEBGPU: location.search === '?webgpu', wait })
  device = game.device
  for (const [name, draw] of Object.entries(game.scenes)) {
    try {
      const canvas = await Promise.race([
        draw(),
        wait(20_000).then(() => Promise.reject(new Error('this takes too long'))),
      ])
      const picture = Object.assign(document.createElement('canvas'), {
        width: WIDTH,
        height: HEIGHT,
        title: name,
      })
      picture.getContext('2d', { willReadFrequently: true }).drawImage(canvas, 0, 0, WIDTH, HEIGHT)
      document.body.append(picture)
      pictures[name] = picture
    } catch (reason) {
      errors.push(`${name}: ${reason?.stack ?? reason}`)
    }
  }
} catch (reason) {
  errors.push(String(reason?.stack ?? reason))
}
const outside = performance
  .getEntriesByType('resource')
  .map((entry) => entry.name)
  .filter((url) => /^https?:/.test(url) && !url.startsWith(location.origin))
window.game = { device, pictures, errors: [...new Set(errors)], outside: [...new Set(outside)] }
document.title = 'done'
