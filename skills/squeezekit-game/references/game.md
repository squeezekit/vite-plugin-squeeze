# Options of `squeezeGame()`

For websites without a game, use [`squeezeWeb()`](https://github.com/squeezekit/vite-plugin-squeeze/blob/main/docs/web.md). All options are optional. Your editor completes them and shows these descriptions. A misspelled option stops the build with a suggestion.

A [progress bar with real numbers](progress-bar.md), [texture atlases](atlas.md), [sharp text at any size](msdf.md) and [games in a worker](how-it-works.md#games-in-a-worker) need no option.

## Parts

### `textures`

**Type:** `boolean | TextureOptions`\
**Default:** `{ format: 'webp', maxSize: false, smallScreens: false }`

PNG and JPEG files that scripts load, for example with `Assets.load()`, `TextureLoader` or `new Image()`. `false` leaves them as they are. The options also count for [texture atlases](atlas.md). [KTX2 files](how-it-works.md#ktx2-files) keep all of their pixels and only get packed better, so just `include` and `exclude` count for them.

| Option         | Default  | Meaning                                                                                                                                                  |
| -------------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`       | `'webp'` | `'avif'` is smaller, takes longer to decode, and does not work in PlayCanvas                                                                             |
| `maxSize`      | `false`  | The longest side in pixels. Sprites and sprite sheets would show another part of the image, so only use it when your textures are on 3D models           |
| `smallScreens` | `false`  | Adds `hero@1x.png` for `hero@2x.png` in `public/`, with half of the width and height. [Your game has to ask for it](#smaller-textures-for-small-screens) |
| `data`         | none     | Globs for textures with numbers. They stay exactly the same. The plugin [finds most of them itself](how-it-works.md#colors-and-numbers)                  |
| `encode`       | none     | Settings of [sharp](https://sharp.pixelplumbing.com/api-output) for `webp` and `avif`. If you set `quality`, the plugin does not raise it any more       |
| `include`      | all      | Only change textures that match                                                                                                                          |
| `exclude`      | none     | Never change textures that match                                                                                                                         |

```ts
import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'

squeezeGame({
  textures: { data: '**/levels/*.png', encode: { webp: { quality: 90 } } },
})
```

#### Smaller textures for small screens

`@2x` in a name means two pixels for each point of the screen. Many computers only have one, and they download four times the pixels that they can show. With `smallScreens: true`, a build adds a file with `@1x` for each texture and each sprite sheet in `public/` that has `@2x` right before its extension.

```ts
import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'

squeezeGame({
  textures: { smallScreens: true },
})
```

Players only get these files when your game asks for them. In PixiJS, this is the code:

```ts
import { Assets } from 'pixi.js'

// `vite dev` has no small files. Screens can also have 1.5 or 3 pixels, and PixiJS only knows 1 and 2 here.
const small = import.meta.env.PROD && window.devicePixelRatio <= 1
await Assets.init({ texturePreference: { resolution: small ? 1 : 2 } })

const hero = await Assets.load('hero@{1,2}x.png')
const sheet = await Assets.load('ui@{1,2}x.json')
```

The report lists files that have no small version, and why. Load those with their full name, such as `ui@2x.json`. [What gets a small version](how-it-works.md#small-screens)

You do not need this code for an [atlas](atlas.md#what-the-plugin-does) of a folder with `@2x` in its name. The import already has the right page.

### `models`

**Type:** `boolean | ModelOptions`\
**Default:** `{ mode: 'small' }`

Options for `squeeze3D()`. `false` leaves glTF models, environment maps (`.hdr` and `.exr`) and Gaussian splats (`.ply`) as they are. `mode: 'small'` gives the smallest download. Use `mode: 'full'` when memory on the graphics card matters more: textures become KTX2 and need about a quarter of it.

For 3D games, `import url from './robot.glb?url&far'` creates a [copy for far away](https://github.com/squeezekit/vite-plugin-squeeze-3d/blob/main/docs/how-it-works.md#copies-for-far-away), with fewer triangles and smaller textures. The game shows it when the model is small on the screen.

### `audio`

**Type:** `boolean | AudioOptions`\
**Default:** `{ mono: 'effects' }`

Options for `squeezeAudio()`. `false` leaves sounds as they are. It needs [ffmpeg](https://ffmpeg.org), which you install yourself. Without it, the build still works, and sounds stay as they are.

With `mono: 'effects'`, sounds of up to 5 seconds get one channel. That needs half of the memory. Engines still place them left or right, because they do that with mono sounds too.

`import effects from './effects?sprite'` puts all sounds of a folder into one file, also with `false`. [More about sound sprites](https://github.com/squeezekit/vite-plugin-squeeze-audio/blob/main/docs/sprites.md)

Sounds in `public/` only lose their tags. Import them in your code, or set `public: 'encode'` if your browsers can [play that](how-it-works.md#sounds).

### `video`

**Type:** `boolean | VideoOptions`\
**Default:** `{}`

Options for `squeezeVideo()`. `false` leaves videos such as cutscenes as they are. It needs [ffmpeg](https://ffmpeg.org) too, and without it, videos stay as they are.

The first build with videos takes long. [Keep the cache](how-it-works.md#videos) on your build server.

### `images`

**Type:** `boolean | ImageOptions`\
**Default:** `{}`

Options for `squeezeImages()`. `false` leaves images in HTML, components and CSS as they are.

### `fonts`

**Type:** `boolean | FontOptions`\
**Default:** `{ characters: 'all' }`

Options for `squeezeFonts()`. `false` leaves all fonts as they are.

Text on a canvas is not drawn again when a second font file arrives. That is why games get all characters in one file. If your text is in HTML, `characters: 'split'` makes the start smaller.

## Game

### `engine`

**Type:** `'three' | 'babylon' | 'playcanvas' | 'pixi' | 'pixi3d'`, or a list of them\
**Default:** `undefined`

The engine of the game. Without it, the plugin looks into your `package.json`, and in those of the folders above when it has none.

### `offline`

**Type:** `boolean | 'all'`\
**Default:** `true`

Puts files into the build that engines load from other servers, such as decoders for Draco, KTX2 and Basis. Decoders that no file of your project needs are left out, because they can be larger than a small game.

- `'all'` adds them too. Use it when your game loads such files from a server.
- `false` changes nothing. The report still lists what comes from other servers.

### `app`

**Type:** `boolean`\
**Default:** `false`

The build goes into a mobile app, for example with Capacitor. `squeezeImages()` then writes one small file for each image, and removes originals that nothing uses.

### `initial`

**Type:** `string | string[]`\
**Default:** `[]`

Globs for the files that the game loads before it starts, such as `['level-1/**', 'ui/*.png']`. They match the paths of your own files, in any folder. HTML, CSS and the scripts of the first page are always a part of it. The script of a worker is not, so add it too, such as `'src/game.worker.ts'`. Without this option, the report can only say how large the start is at least and at most.

### `budget`

**Type:** `'crazygames' | 'poki' | BudgetOptions`\
**Default:** `undefined`

Limits for the size of the game. Sizes are numbers of bytes, or text such as `'8 MB'` and `'500 kB'`.

| Option         | Meaning                                                                           |
| -------------- | --------------------------------------------------------------------------------- |
| `portal`       | Start with the rules of `'crazygames'` or `'poki'`. The other options win over it |
| `initial`      | What players download before the game starts                                      |
| `total`        | All files together                                                                |
| `files`        | The number of files                                                               |
| `memory`       | Memory on the graphics card when everything is loaded                             |
| `otherServers` | `false` allows no files from other servers                                        |
| `onExceed`     | `'warn'` prints a warning, and `'fail'` stops the build. The default is `'warn'`  |

The [rules of the portals](how-it-works.md#portals) are from December 2026.

## Build

### `cacheDir`

**Type:** `string`\
**Default:** `undefined`

Where finished files are kept. Each kind of file has its own folder in it. Without it, this is `node_modules/.cache/squeezekit`. The plugin never deletes files there.

### `concurrency`

**Type:** `number`\
**Default:** `undefined`

How many files are created at the same time. Without it, this is half of the processor cores, and at most 8.

### `onError`

**Type:** `'fail' | 'warn'`\
**Default:** `'fail'`

What to do when a file cannot be read: stop the build, or print a warning and keep the file.

### `report`

**Type:** `'summary' | 'verbose' | false`\
**Default:** `'summary'`

What to print after a build. `'verbose'` lists every texture, and why some files stayed as they were.

`cacheDir`, `concurrency`, `onError` and `report` also count for models, sounds, videos, images and fonts, unless you set them there. Only `concurrency` does not count for videos, because one of them already uses most of the processor.

## Environment variables

They win over the options.

| Variable                      | Value                                                                                                                                                            |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SQUEEZEKIT_GAME_DISABLE`     | `1` turns `squeezeGame()` and all of its parts off. Only [atlases](atlas.md), [letters](msdf.md) and sound sprites still work. Atlases and letters are PNG files |
| `SQUEEZEKIT_GAME_CACHE_DIR`   | [`cacheDir`](#cachedir)                                                                                                                                          |
| `SQUEEZEKIT_GAME_CONCURRENCY` | [`concurrency`](#concurrency)                                                                                                                                    |
