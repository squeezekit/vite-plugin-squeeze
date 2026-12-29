# Options of `squeezeWeb()`

All options are optional. Your editor completes them and shows these descriptions. A misspelled option stops the build with a suggestion.

`squeezeWeb()` contains five plugins with one set of options. Each part takes the options of its plugin, or `false` to turn it off:

```ts
import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'

squeezeWeb({
  images: { formats: ['avif', 'webp'] },
  fonts: { languages: ['tr', 'en'] },
  audio: false,
})
```

Images that a script reads with `new Image()` or a canvas stay as they are, because they can contain data. [`squeezeGame()`](https://github.com/squeezekit/vite-plugin-squeeze/blob/main/docs/game.md) makes them smaller.

## Parts

### `images`

**Type:** `boolean | ImageOptions`\
**Default:** `{}`

Images in HTML, React, Vue, Svelte, Markdown and CSS become AVIF and WebP in several sizes, and icon links are completed, also in components. This also works with SvelteKit, React Router and Nuxt. These are the [options of `squeezeImages()`](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/options.md).

### `fonts`

**Type:** `boolean | FontOptions`\
**Default:** `{ characters: 'split' }`

The characters that your site needs are in a first, small file. Browsers load the rest only when a page needs it, so no letter is lost. Fonts with emoji are divided too, so a page does not load all of them to show one. These are the [options of `squeezeFonts()`](https://github.com/squeezekit/vite-plugin-squeeze-fonts/blob/main/docs/options.md).

### `video`

**Type:** `boolean | VideoOptions`\
**Default:** `{}`

Videos become AV1 and H.264, with a poster and a smaller version for phones. This needs [ffmpeg](https://ffmpeg.org), which you install yourself. Without it, the build still works, and videos stay as they are. These are the [options of `squeezeVideo()`](https://github.com/squeezekit/vite-plugin-squeeze-video/blob/main/docs/options.md).

For films, `video: { videos: { '**/film.mp4': { streaming: true } } }` lets browsers change between several qualities while they play. [When this helps](https://github.com/squeezekit/vite-plugin-squeeze-video/blob/main/docs/how-it-works.md#long-videos)

The first build with videos takes long. Keep `node_modules/.cache/squeezekit` between builds on your build server.

### `audio`

**Type:** `boolean | AudioOptions`\
**Default:** `{}`

Sounds become Opus and AAC. This needs [ffmpeg](https://ffmpeg.org) too. These are the [options of `squeezeAudio()`](https://github.com/squeezekit/vite-plugin-squeeze-audio/blob/main/docs/options.md).

`import effects from './effects?sprite'` puts all sounds of a folder into one file, also with `false`. [More about sound sprites](https://github.com/squeezekit/vite-plugin-squeeze-audio/blob/main/docs/sprites.md)

### `models`

**Type:** `boolean | ModelOptions`\
**Default:** `{ mode: 'safe' }`

glTF models become smaller and still open without a decoder. `mode: 'small'` makes them even smaller when the plugin knows your engine, and adds the decoder. `mode: 'full'` also needs less memory on the graphics card. Environment maps (`.hdr` and `.exr`) get smaller without a loss, and Gaussian splats (`.ply`) when your viewer can read the result. These are the [options of `squeeze3D()`](https://github.com/squeezekit/vite-plugin-squeeze-3d/blob/main/docs/options.md).

## Files in workers

Models, sounds, videos and sound sprites that the code of a worker imports become smaller too. You add nothing to `worker.plugins`. The decoders for models work there too. [More about models in workers](https://github.com/squeezekit/vite-plugin-squeeze-3d/blob/main/docs/how-it-works.md#workers)

## Size of the pages

After a build, the plugin prints what a new visitor downloads when a page opens:

```
[@squeezekit/vite-plugin-squeeze] 2 pages, a new visitor downloads at most 736.4 kB
  index.html  736.4 kB: HTML 1.1 kB, scripts 1.2 kB, styles 995 B, fonts 97.9 kB, images 491.5 kB, media 143.8 kB
  about/index.html  1.2 kB: HTML 184 B, styles 995 B
  Budget  fits
```

The summary lists the three largest pages. `report: 'verbose'` lists all of them, with every file.

### `budget`

**Type:** `string | number | WebBudgetOptions`\
**Default:** `undefined`

The most that each page may download, as text such as `'1 MB'` or `'300 kB'`, or as a number of bytes. An object has limits for each kind of file:

```ts
import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'

squeezeWeb({
  budget: { page: '1 MB', scripts: '200 kB', fonts: '100 kB', onExceed: 'fail' },
})
```

| Name       | What counts                                                      |
| ---------- | ---------------------------------------------------------------- |
| `page`     | Everything together, with the HTML                               |
| `scripts`  | JavaScript, without files that a script loads with `import()`    |
| `styles`   | Stylesheets                                                      |
| `fonts`    | Fonts for the characters, weights and styles that the page needs |
| `images`   | Images in HTML and CSS, without those with `loading="lazy"`      |
| `media`    | Videos and sounds with `autoplay`                                |
| `onExceed` | `'warn'` prints a warning, `'fail'` stops the build              |

`onExceed` is `'warn'` when you do not set it. The message names the page and its largest files.

## How pages are measured

The plugin reads the finished HTML and CSS like a browser does. It counts for a visitor with a current browser and a sharp laptop screen (1440 x 900, two pixels for each point). Of all versions of an image, only the one for this screen counts. Phones download the same files or smaller ones.

HTML, scripts, stylesheets and SVG count as gzip, as most servers send them. Images, WOFF2 fonts and videos count as they are.

A build does not know everything:

- **Pages that scripts create.** In an app with React, Vue or Svelte, the HTML file is almost empty. Scripts, stylesheets and fonts count, but not the images that components show. The report says so.
- **Pages that a framework writes after the build**, for example with SvelteKit. The plugin measures the scripts and stylesheets that every page starts with. If it does not know them, it prints a warning when there is a budget.
- **Files from other servers.** The report lists them without their size.
- **What loads soon after**, such as `import()` right at the start, or lazy images at the top of the page. Icons do not count either.

## Build

These options count for all parts, unless you set them there. Only `concurrency` does not count for videos, because one of them already uses most of the processor.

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

What to print after a build. `'verbose'` lists every file, and why some stayed as they were.

## Environment variables

They win over the options.

| Variable                     | Value                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------- |
| `SQUEEZEKIT_WEB_DISABLE`     | `1` turns `squeezeWeb()` and all of its parts off. Only sound sprites still work |
| `SQUEEZEKIT_WEB_CACHE_DIR`   | [`cacheDir`](#cachedir)                                                          |
| `SQUEEZEKIT_WEB_CONCURRENCY` | [`concurrency`](#concurrency)                                                    |
