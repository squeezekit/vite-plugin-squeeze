# Texture atlases

An atlas is one texture with many small images. Your game downloads one file instead of hundreds, and the graphics card draws many sprites at once. `squeezeGame()` creates it from a folder:

```ts
import tiles from './sprites/tiles?atlas'
```

You keep your single files, and there is no program to run. When you add, change or remove an image, the atlas follows, also in `vite dev`. It is a part of `squeezeGame()`, and `squeezeWeb()` does not have it. Nothing changes for folders that you do not import with `?atlas`.

The name of a sprite is its path in the folder with its extension, such as `grass.png` or `walk/01.png`.

## TypeScript

Add this line to `src/vite-env.d.ts`, or to any other `.d.ts` file of your project:

```ts
/// <reference types="@squeezekit/vite-plugin-squeeze/client" />
```

It also has the types for sound sprites.

## PixiJS

```ts
import { Assets, Sprite, Spritesheet, type Texture } from 'pixi.js'
import tiles from './sprites/tiles?atlas'

const textures: Record<string, Texture> = {}
for (const page of tiles.pages) {
  const sheet = new Spritesheet(await Assets.load(page.image), page)
  Object.assign(textures, await sheet.parse())
}

const grass = new Sprite(textures['grass.png'])
```

`Assets.load()` cannot load `tiles` itself, because it is an object and not the URL of a JSON file.

## Phaser

```ts
import { Scene } from 'phaser'
import tiles from './sprites/tiles?atlas'

export class Level extends Scene {
  preload() {
    // Phaser accepts an object here, but its types only know the URL of a file.
    this.load.multiatlas('tiles', tiles as never)
  }

  create() {
    this.add.image(100, 100, 'tiles', 'grass.png')
  }
}
```

This works with any number of pages. We tested it with Phaser 4.

Phaser does not read the scale of an atlas. If your folder has [`@2x`](#what-the-plugin-does) in its name, make each image smaller yourself. Do not use a fixed 0.5, because the scale is 1 for the page for small screens:

```ts
image.setScale(1 / tiles.pages[0]!.meta.scale)
```

## three.js

```ts
import { LinearFilter, Sprite, SpriteMaterial, SRGBColorSpace, TextureLoader } from 'three'
import tiles from './sprites/tiles?atlas'

const loader = new TextureLoader()
const pages = await Promise.all(
  tiles.pages.map(async (page) => {
    const texture = await loader.loadAsync(page.image)
    texture.colorSpace = SRGBColorSpace
    // Smaller versions of the whole atlas would mix sprites that are next to each other.
    texture.generateMipmaps = false
    texture.minFilter = LinearFilter
    return { ...page, texture }
  }),
)

/** One pixel of the image is one unit in the scene. With `@2x`, it is half a unit. */
export function createSprite(name: string): Sprite {
  const page = pages.find(({ frames }) => name in frames)
  if (!page) throw new Error(`There is no sprite ${name}`)
  const { frame, spriteSourceSize: part, sourceSize } = page.frames[name]!
  const { size, scale } = page.meta
  // All copies share one texture on the graphics card.
  const map = page.texture.clone()
  map.repeat.set(frame.w / size.w, frame.h / size.h)
  map.offset.set(frame.x / size.w, 1 - (frame.y + frame.h) / size.h)
  const sprite = new Sprite(new SpriteMaterial({ map }))
  sprite.scale.set(frame.w / scale, frame.h / scale, 1)
  // The middle of the whole image, also when it lost transparent edges.
  sprite.center.set((sourceSize.w / 2 - part.x) / frame.w, 1 - (sourceSize.h / 2 - part.y) / frame.h)
  return sprite
}
```

## Other engines

`tiles.pages` is a list. Each page has the `image`, and `frames` and `meta` in the JSON format of TexturePacker, which many engines read. Sprites are never rotated. Check that your engine knows `spriteSourceSize`, or sprites without their transparent edges are in the wrong place.

`tiles.textures` has the same content for the `multiatlas()` of Phaser.

## What the plugin does

- **Transparent edges** are cut off when this saves space. Engines still show the sprite in its full size and in the right place.
- **Space between sprites.** Each one has two of its own pixels around it, so neighbors do not shine through when you scale or move it.
- **Images that look the same** are stored once. Each name still works.
- **More pages.** A page has at most 4096 x 4096 pixels, because practically all phones can load this, or [`textures.maxSize`](game.md#textures) if it is smaller. When a page is full, the next one starts. That is why the examples use all pages.
- **Format.** A page becomes WebP or AVIF, with the [options for textures](game.md#textures). A build checks its quality like that of other textures. When one of the images does not match `include`, or matches `exclude`, the atlas is a PNG file.
- **Exact files.** Images that match [`textures.data`](game.md#textures) get their own page without any loss. Use this for pixel art.
- **`@2x`.** When the folder has a name such as `tiles@2x`, or a file such as `coin@2x.png`, it has two pixels for each point, and `meta.scale` is 2. PixiJS then shows it at half of its size. With [`smallScreens`](game.md#smaller-textures-for-small-screens), the build also creates a page with half of the pixels, and the import has the right one for the screen of the player. In PixiJS, you change nothing in your code. In other engines, use `meta.scale`, as in the examples.
- **Tiny pages** become a part of your script, like other small files in Vite.

The order of the files and your computer make no difference. The same images give the same atlas.

## What does not belong into an atlas

- **Images that repeat**, such as the ground in a `TilingSprite`, or a texture with `RepeatWrapping`. They would repeat the whole atlas. The plugin cannot see this, so keep them in another folder.
- **Large images**, such as backgrounds. An atlas is in the memory of the graphics card as a whole, even when the game shows one sprite of it. The report names images with more than a million pixels. Those that do not fit on a page are left out.
- **Animated files, GIF and SVG files.** They are left out, and the report says why. `vite dev` prints a warning.
- **Textures of 3D models.** They need smaller versions for the distance.

Create one folder for things that are on the screen together, such as one for each level.

## When it helps

We measured this with drawn sprites of 32 to 96 pixels, in PixiJS and Edge. The single files were made by the same plugin. The time is for loading all sprites as WebP over HTTP/2, after PixiJS is ready. The slow networks were simulated.

|                             | 50 files | Atlas   | 300 files | Atlas    |
| --------------------------- | -------- | ------- | --------- | -------- |
| Requests for images         | 50       | 1       | 300       | 1        |
| Images as WebP              | 46.6 kB  | 43.0 kB | 285.0 kB  | 256.3 kB |
| Images as AVIF              | 53.8 kB  | 33.7 kB | 328.1 kB  | 200.0 kB |
| Graphics memory             | 1.45 MB  | 0.88 MB | 9.13 MB   | 5.35 MB  |
| Time with 4 Mbit/s, 150 ms  | 849 ms   | 282 ms  | 4.7 s     | 0.7 s    |
| Time with 20 Mbit/s, 40 ms  | 253 ms   | 92 ms   | 1.4 s     | 0.2 s    |
| Time without a slow network | 53 ms    | 31 ms   | 215 ms    | 69 ms    |

Vite puts imported files below 4 kB into scripts by default. That needs fewer requests, but the scripts grow. With 4 Mbit/s, the whole page with 300 sprites was ready after 3.2 s then. With only single files, it took 5.4 s, and with the atlas 1.3 s.

- **It helps most with many small files.** The time goes down because there are fewer requests. The bytes of WebP files only change by about 10%.
- **It saves memory when images have transparent edges.** Pictures of an animation needed 78% less. Tiles without such edges need more memory, because of the space between them: 27% more with 32 pixels, and 56% more with 16 pixels.
- **It does not help with a few large images.** Twelve tiles with 512 pixels got 7% larger.
- **One change, one new file.** After an update of your game, players download the whole atlas again, and not only the image that changed.
- **Flat icons** can lose a little. Alone, they often stay exact, and on a page with other images they do not. Add them to `textures.data` when you see it.

## What to know

**Workers.** The import works there too. A worker does not know the screen of the player. For a folder with `@2x` in its name and `smallScreens`, send the number with your first message, and set it before you use the atlas:

```ts
import tiles from './sprites/tiles@2x?atlas'

self.onmessage = ({ data }) => {
  Object.assign(self, { devicePixelRatio: data.devicePixelRatio })
  start(data.canvas, tiles.pages)
}
```

Without it, players get the large page. An atlas does not work in a worker with `?worker&inline`, unless it is so small that it is a part of the script. [More about workers](how-it-works.md#games-in-a-worker)

**Progress bars.** Use the URL of the page: `sizeOf(page.image)`. [More about progress bars](progress-bar.md)

**`initial`.** Globs for single images also find the atlas that contains them. It counts as a whole.

**`SQUEEZEKIT_GAME_DISABLE`.** Atlases still work, because your code needs them. They are PNG files then.

**Tests.** Vitest reads your Vite config, so the import works there too. Other tools do not know `?atlas`.
