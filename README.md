<img src="https://raw.githubusercontent.com/squeezekit/vite-plugin-squeeze/main/.github/brand/banner.png" width="100%" alt="Squeeze: makes websites and web games smaller" />

# @squeezekit/vite-plugin-squeeze

Makes a whole website or web game smaller at build time, with one line. It contains all SqueezeKit plugins, and two functions with the right settings:

| Your project | Use             |
| ------------ | --------------- |
| A website    | `squeezeWeb()`  |
| A web game   | `squeezeGame()` |

Use it to compress the textures, glTF models and sounds of a three.js or PixiJS game, or to optimize the images, fonts and videos of a website, without a separate asset step.

_This is the bundle of [SqueezeKit](https://github.com/squeezekit), a family of Vite plugins that make websites lighter._

**Free for personal projects and small companies.** Companies with more than US $500,000 a year or more than 50 people [need the bundle license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md#prices). It covers both functions and all SqueezeKit packages.

## Install

```bash
npm install -D @squeezekit/vite-plugin-squeeze
```

Then add one of the functions to your Vite config:

```ts
import { defineConfig } from 'vite'
import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'

export default defineConfig({
  plugins: [squeezeWeb()],
})
```

For a game, use `squeezeGame()` instead. It needs Vite 8 or later (or Vite+) and Node.js 26 or later. You write your code as always, and `vite dev` uses the original files.

## What they do

|                                                          | `squeezeWeb()`             | `squeezeGame()`                                                      |
| -------------------------------------------------------- | -------------------------- | -------------------------------------------------------------------- |
| Images in HTML, components and CSS                       | AVIF, WebP, sizes, icons   | The same                                                             |
| Fonts                                                    | Split, so pages start fast | All characters in one file, for text on a canvas                     |
| Videos and sounds                                        | Yes                        | Yes, short sounds become mono                                        |
| glTF models                                              | Open without a decoder     | The smallest download                                                |
| Textures that scripts load, such as with `TextureLoader` | Stay as they are           | WebP, and normal maps stay exact                                     |
| Smaller textures for small screens, such as `@1x` files  | No                         | [If you turn it on](docs/game.md#smaller-textures-for-small-screens) |
| Decoders of the engine in the build, so it works offline | Only for changed models    | Draco, KTX2 and Basis                                                |
| Sizes of all files for a progress bar                    | No                         | [If your game asks for them](#a-progress-bar-with-real-numbers)      |
| Report about graphics memory                             | Models                     | Models and textures                                                  |
| Size budget                                              | For each page              | For the game, or for CrazyGames and Poki                             |

`squeezeGame()` knows three.js, Babylon.js, PlayCanvas, PixiJS and PixiJS 3D, and finds yours in `package.json`. A site that contains a game only needs `squeezeGame()`, because it makes pages smaller too.

Videos and sounds need [ffmpeg](https://ffmpeg.org), which you install yourself, for example with `brew install ffmpeg`. Without it, they stay as they are.

If you only need one kind of file, such as images, install [that plugin](https://github.com/squeezekit) alone.

## A budget for websites

```ts
import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'

squeezeWeb({
  budget: { page: '1 MB', scripts: '200 kB', onExceed: 'fail' },
})
```

A page that downloads more than this stops the build, and the message names the largest files. `budget: '1 MB'` only prints a warning. The report always shows the size of your pages. Images that scripts show are not counted, so in an app the numbers are too low. [How pages are measured](docs/web.md#how-pages-are-measured)

## A budget for games

```ts
import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'

squeezeGame({
  budget: { portal: 'crazygames', initial: '20 MB', onExceed: 'fail' },
  initial: ['level-1/**', 'ui/*.png'],
})
```

`initial` says what your game loads before it starts. A build cannot know that alone.

## A progress bar with real numbers

Loading bars often count files, because a server that compresses files does not say how large they are. After a build, `squeezeGame()` knows it, and your game can ask:

```ts
import { createProgress } from '@squeezekit/vite-plugin-squeeze/progress'

const progress = createProgress([robot, ground, 'enemy.png'], (share) => {
  bar.value = share
})
manager.onProgress = progress.done
```

This is for the `LoadingManager` of three.js. For PixiJS, there is `sizeOf()`. [Examples for all engines](docs/progress-bar.md)

## The report for games

```
[@squeezekit/vite-plugin-squeeze] three.js 0.188.0, 23 files, 5.65 MB
  Textures         4 files from scripts, 1.08 MB -> 350.9 kB (-68%), 4 created, 0 from cache
  Start            between 796.0 kB and 5.65 MB. "initial" can say what loads first
  Graphics memory  8.13 MB when all is loaded: 5 textures 3.45 MB, 2 models 4.68 MB
    assets/robot-draco.glb  2.60 MB, 23364 triangles, 7 draw calls
    assets/robot.glb  2.08 MB, 23364 triangles, 7 draw calls
    assets/bumps.png  1.40 MB, 512x512
  Poki             fits
```

This is the small game in `playground/`. With three.js, its textures and models went from 2.22 MB to 639 kB. With PixiJS alone, they went to 843 kB, because the plugin only uses Meshopt when it knows the glTF loader. The game looks the same in all five engines, with WebGL and WebGPU, while every other server is blocked.

## Documentation

- [Options of `squeezeWeb()`](docs/web.md)
- [Options of `squeezeGame()`](docs/game.md)
- [A progress bar for games, with real numbers](docs/progress-bar.md)
- [How `squeezeGame()` works, and its limits](docs/how-it-works.md)
- [Changelog](CHANGELOG.md)

### For AI assistants

The package contains a skill for websites and one for games. They teach your coding assistant to set up and configure the plugin. Run this once after you install the package:

```bash
npx skills sync --include @squeezekit/vite-plugin-squeeze
```

You can also install the skills from GitHub:

```bash
npx skills add squeezekit/vite-plugin-squeeze
```

There is also an [llms.txt](llms.txt) with a short summary and links to all documentation.

## Roadmap

Ideas for the next versions. They have no dates yet, and the order can change. If you need one of them, or something else, please [open an issue](https://github.com/squeezekit/vite-plugin-squeeze/issues).

For games:

- **Texture atlases.** Put many small images into one texture.
- **Sharp text at any size.** Create MSDF fonts from normal ones.
- **Workers.** Change textures and URLs in their code too.
- **Files that stay as they are today:** loose KTX2 files, and fonts that scripts load.

For websites and games, everything that the single plugins get: [images](https://github.com/squeezekit/vite-plugin-squeeze-images#roadmap), [fonts](https://github.com/squeezekit/vite-plugin-squeeze-fonts#roadmap), [3D models](https://github.com/squeezekit/vite-plugin-squeeze-3d#roadmap), [sounds](https://github.com/squeezekit/vite-plugin-squeeze-audio#roadmap) and [videos](https://github.com/squeezekit/vite-plugin-squeeze-video#roadmap).

## Contributing

Bug reports and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The source code is public under the [Business Source License 1.1](LICENSE):

- **Free** for you and for companies with up to US $500,000 a year and up to 50 people.
- **Larger companies** need the [bundle license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md#prices), from US $99 a month. It covers websites and games, and all SqueezeKit packages.
- You cannot offer the plugin, or a copy of it, as a competing product.
- Each version changes to the MIT license four years after its release.

[The license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md). The folder `draco/` contains the [Draco](draco/README.md) decoder under the Apache License 2.0.
