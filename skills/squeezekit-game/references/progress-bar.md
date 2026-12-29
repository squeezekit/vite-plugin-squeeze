# A progress bar with real numbers

Most loading bars count files, so a small icon moves them as far as a large model. Or they ask the server how large a file is, and a server that compresses files does not say it, or says a wrong number.

A build with `squeezeGame()` knows how many bytes each file has. Your game can import these numbers:

```ts
import { createProgress, sizeOf } from '@squeezekit/vite-plugin-squeeze/progress'
```

- `createProgress(files, onChange)` is for three.js, Babylon.js, PlayCanvas and your own loaders. Give it the files that belong to your bar, and tell it when they arrive.
- `sizeOf(files)` returns the bytes of a file, or of several files together. PixiJS needs nothing else.

There is no option to set. The code adds about 1 kB to your game, and a game that does not import it does not get a byte more.

## three.js

```ts
import { LoadingManager, TextureLoader } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createProgress } from '@squeezekit/vite-plugin-squeeze/progress'
import ground from './assets/ground.png'
import robot from './assets/robot.glb?url'

const bar = document.querySelector('progress')!
const progress = createProgress([ground, robot, 'enemy.png'], (share) => {
  bar.value = share
})
const manager = new LoadingManager()
manager.onProgress = progress.done

const textures = new TextureLoader(manager)
const models = new GLTFLoader(manager)
await Promise.all([
  textures.loadAsync(ground),
  textures.loadAsync('enemy.png'),
  // For large files, so the bar also moves while they load.
  models.loadAsync(robot, ({ loaded }) => progress.loaded(robot, loaded)),
])
```

`share` is a number from 0 to 1. The page has a `<progress>` element here, but any other bar works too, such as `bar.style.width = share * 100 + '%'`.

## PixiJS

PixiJS has its own progress. Give it the size of each file as `progressSize`:

```ts
import { Assets } from 'pixi.js'
import { sizeOf } from '@squeezekit/vite-plugin-squeeze/progress'
import ground from './assets/ground.png'

const bar = document.querySelector('progress')!
const files = [ground, 'enemy.png'].map((src) => ({ src, progressSize: sizeOf(src) }))
// This sprite sheet has two files, and PixiJS loads the image itself.
const ui = { src: 'ui.json', progressSize: sizeOf(['ui.json', 'ui.png']) }

await Assets.load([...files, ui], (share) => {
  bar.value = share
})
```

For a [texture atlas](atlas.md), use the URL of each page: `sizeOf(page.image)`. For the [letters of a font](msdf.md), it is `sizeOf(inter.pages[0])`.

The bar moves each time a file is done, because PixiJS does not report parts of a file.

With [`smallScreens`](game.md#smaller-textures-for-small-screens), use the name of the file that PixiJS chooses: `sizeOf(small ? 'hero@1x.png' : 'hero@2x.png')`.

## Babylon.js

```ts
import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import '@babylonjs/loaders/glTF'
import { createProgress } from '@squeezekit/vite-plugin-squeeze/progress'
import ground from './assets/ground.png'
import robot from './assets/robot.glb?url'

const bar = document.querySelector('progress')!
const progress = createProgress([ground, robot], (share) => {
  bar.value = share
})

// `scene` is the scene of your game.
new Texture(ground, scene, { onLoad: () => progress.done(ground) })
await ImportMeshAsync(robot, scene, { onProgress: ({ loaded }) => progress.loaded(robot, loaded) })
progress.done(robot)
```

With an `AssetsManager`, call `progress.done()` in `onTaskSuccess` and in `onTaskError`.

## PlayCanvas

```ts
import { Asset, AssetListLoader } from 'playcanvas'
import { createProgress } from '@squeezekit/vite-plugin-squeeze/progress'
import ground from './assets/ground.png'
import robot from './assets/robot.glb?url'

const bar = document.querySelector('progress')!
const progress = createProgress([ground, robot], (share) => {
  bar.value = share
})
const assets = [
  new Asset('ground', 'texture', { url: ground }),
  new Asset('robot', 'container', { url: robot }),
]
for (const asset of assets) {
  asset.on('progress', (bytes: number) => progress.loaded(asset.getFileUrl()!, bytes))
}

// `app` is the application of your game.
const loader = new AssetListLoader(assets, app.assets)
loader.on('progress', (asset: Asset) => progress.done(asset.getFileUrl()!))
await new Promise<void>((ready) => loader.load(() => ready()))
```

PlayCanvas only sends the first event when the server says how large a file is. Without it, the bar moves each time a file is done.

## Your own loader

```ts
import { createProgress } from '@squeezekit/vite-plugin-squeeze/progress'
import music from './assets/music.mp3'

const bar = document.querySelector('progress')!
const files = [music, 'levels/1.json']
const progress = createProgress(files, (share) => {
  bar.value = share
})

async function load(url: string): Promise<ArrayBuffer> {
  const response = await fetch(url)
  const file = await response.arrayBuffer()
  progress.done(url)
  return file
}
await Promise.all(files.map(load))
```

If your loader knows how much of a file is here, call `progress.loaded(url, bytes)` too. `bytes` is everything so far, and not only the last part.

## In a worker

The sizes are in the page, so a worker has to get them. Send the result of `getSizes()` with your first message:

```ts
import { getSizes } from '@squeezekit/vite-plugin-squeeze/progress'

const bar = document.querySelector('progress')!
const canvas = document.querySelector('canvas')!.transferControlToOffscreen()
const worker = new Worker(new URL('./game.worker.ts', import.meta.url), { type: 'module' })
worker.onmessage = ({ data }) => {
  bar.value = data.share
}
worker.postMessage({ canvas, sizes: getSizes() }, [canvas])
```

Call `setSizes()` in the worker before everything else. After that, all examples of this page work there too:

```ts
import { createProgress, setSizes } from '@squeezekit/vite-plugin-squeeze/progress'
import ground from './assets/ground.png'

self.onmessage = ({ data }) => {
  setSizes(data.sizes)
  const progress = createProgress([ground], (share) => self.postMessage({ share }))
  // Load your files here, and call `progress.done()`.
}
```

Without `setSizes()`, the bar counts files. When only a worker has a progress bar, the build prints a warning, because the page has no sizes to send.

## Show megabytes

```ts
import { createProgress, sizeOf } from '@squeezekit/vite-plugin-squeeze/progress'

const files = ['levels/1.json', 'enemy.png']
const text = document.querySelector('output')!
const total = sizeOf(files)

const progress = createProgress(files, (share) => {
  const percent = `${Math.floor(share * 100)}%`
  text.value = total ? `${percent} of ${(total / 1e6).toFixed(1)} MB` : percent
})
```

These are the bytes of the files themselves. When a server compresses them, the download is smaller. Loaders count the same bytes, because the browser unpacks a file before they see it.

## What to know

**A full bar is not a ready game.** `share` is exactly 1 when all files are done. It never gets larger, and it never goes back, also when a loader starts again after an error. Engines still need a moment to prepare the files. Start your game when your loader is ready, as in the examples.

**Files that fail.** Call `progress.done()` for them too, or the bar never gets full. The `LoadingManager` of three.js does this itself.

**Names.** Use the same URL that you load. It can be relative, absolute, or on your CDN.

**Unknown files**, such as those from another server, count as much as the others do on average. `sizeOf()` returns `undefined` for them.

**Files that are not in your list** change nothing. That is why it is fine when three.js also reports decoders and textures inside of models.

**Small files** that Vite puts into your scripts have 0 bytes, because they are already there.

**`vite dev`** does not know the sizes. `sizeOf()` returns `undefined`, and the bar counts files. The same happens without the plugin, for example in tests.

**Frameworks.** Vite has to write the HTML file. SvelteKit and others write it themselves after the build, so the bar counts files there, and the build prints a warning.

**`squeezeWeb()`** does not write the sizes. Use `squeezeGame()`.

## How it works

At the end of a build, the plugin writes a list of sizes into each HTML file whose scripts need it. The report shows how large it is: about 16 bytes for each file. For 2,000 files, this is 32 kB, or 17 kB when the server compresses it. It contains the files that scripts import, and those in `public/`. It does not contain pages, scripts, stylesheets and files that nothing uses.

The list is not in a script, because a changed file in `public/` would not change the name of the script. Players with the old script in their cache would get wrong numbers. Browsers ask for the HTML file each time, and your scripts stay the same.
