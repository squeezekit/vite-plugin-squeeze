# Options of `squeezeGame()`

For websites without a game, use [`squeezeWeb()`](https://github.com/squeezekit/vite-plugin-squeeze/blob/main/docs/web.md). All options are optional. Your editor completes them and shows these descriptions. A misspelled option stops the build with a suggestion.

## Parts

### `textures`

**Type:** `boolean | TextureOptions`\
**Default:** `{ format: 'webp', maxSize: false }`

PNG and JPEG files that scripts load, for example with `Assets.load()`, `TextureLoader` or `new Image()`. `false` leaves them as they are.

| Option    | Default  | Meaning                                                                                                                                            |
| --------- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `format`  | `'webp'` | `'avif'` is smaller, takes longer to decode, and does not work in PlayCanvas                                                                       |
| `maxSize` | `false`  | The longest side in pixels. Sprites and sprite sheets would show another part of the image, so only use it when your textures are on 3D models     |
| `data`    | none     | Globs for textures with numbers. They stay exactly the same. The plugin [finds most of them itself](how-it-works.md#colors-and-numbers)            |
| `encode`  | none     | Settings of [sharp](https://sharp.pixelplumbing.com/api-output) for `webp` and `avif`. If you set `quality`, the plugin does not raise it any more |
| `include` | all      | Only change textures that match                                                                                                                    |
| `exclude` | none     | Never change textures that match                                                                                                                   |

```ts
import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'

squeezeGame({
  textures: { data: '**/levels/*.png', encode: { webp: { quality: 90 } } },
})
```

### `models`

**Type:** `boolean | ModelOptions`\
**Default:** `{ mode: 'small' }`

Options for `squeeze3D()`. `false` leaves glTF models as they are. `mode: 'small'` gives the smallest download. Use `mode: 'full'` when memory on the graphics card matters more: textures become KTX2 and need about a quarter of it.

### `audio`

**Type:** `boolean | AudioOptions`\
**Default:** `{ mono: 'effects' }`

Options for `squeezeAudio()`. `false` leaves sounds as they are. It needs [ffmpeg](https://ffmpeg.org), which you install yourself. Without it, the build still works, and sounds stay as they are.

With `mono: 'effects'`, sounds of up to 5 seconds get one channel. That needs half of the memory. Engines still place them left or right, because they do that with mono sounds too.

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

Options for `squeezeFonts()`. `false` leaves fonts in CSS as they are.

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

Globs for the files that the game loads before it starts, such as `['level-1/**', 'ui/*.png']`. They match the paths of your own files, in any folder. HTML, CSS and the scripts of the first page are always a part of it. Without this option, the report can only say how large the start is at least and at most.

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

| Variable                      | Value                                              |
| ----------------------------- | -------------------------------------------------- |
| `SQUEEZEKIT_GAME_DISABLE`     | `1` turns `squeezeGame()` and all of its parts off |
| `SQUEEZEKIT_GAME_CACHE_DIR`   | [`cacheDir`](#cachedir)                            |
| `SQUEEZEKIT_GAME_CONCURRENCY` | [`concurrency`](#concurrency)                      |
