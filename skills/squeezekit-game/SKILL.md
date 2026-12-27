---
name: squeezekit-game
description: Set up, configure and debug squeezeGame from @squeezekit/vite-plugin-squeeze, a Vite plugin that makes web games smaller at build time (textures, glTF models, sounds, videos, images, fonts, offline decoders, size budgets). Use it when a game or 3D app built with Vite or Vite+ uses three.js, Babylon.js, PlayCanvas, PixiJS or PixiJS 3D and is large, slow to start, needs too much graphics memory, loads files from a CDN, or has to fit CrazyGames, Poki or a Capacitor app, and when the code mentions squeezeGame.
---

# SqueezeKit for games

`squeezeGame()` from `@squeezekit/vite-plugin-squeeze` makes the files of a web game smaller during `vite build`: textures, models, sounds, videos, images and fonts. It also puts the decoders of the engine into the build, and reports what the game costs. The source code and the original files stay the same.

## Set it up

1. Check the requirements: Vite 8 or later (or Vite+) and Node.js 26 or later. Do not install it with an older Vite.
2. Install it: `npm install -D @squeezekit/vite-plugin-squeeze`, or the same with the package manager of the project. Tell the user about the license: it is free for people and for companies with up to US $500,000 a year and up to 50 people, and larger companies need the [bundle license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
3. Add it to the Vite config, next to the plugins that are already there. The order does not matter.

   ```ts
   import { defineConfig } from 'vite'
   import { squeezeGame } from '@squeezekit/vite-plugin-squeeze'

   export default defineConfig({
     plugins: [squeezeGame()],
   })
   ```

4. Remove `squeezeWeb()`, `squeezeImages()`, `squeezeFonts()`, `squeeze3D()`, `squeezeAudio()` and `squeezeVideo()` from the config if they are there. `squeezeGame()` does their work, also for pages around the game. Move their options to `images`, `fonts`, `models`, `audio` and `video`.
5. If the game has sounds or videos, check ffmpeg with `ffmpeg -version`. If it is missing, ask the user to install it, for example with `brew install ffmpeg`.
6. Look for textures that contain numbers, such as levels that code reads from an image, and add them to `textures.data`.
7. Set `initial` to the files that the game loads before it starts, so the report can say how large the start is.
8. Run the build, read the report and play the game. Compare it with `vite dev`, which uses the original files.

Start without options. The defaults suit most projects.

## Choose settings

| Goal                                           | Setting                                          |
| ---------------------------------------------- | ------------------------------------------------ |
| A game for CrazyGames or Poki                  | `budget: 'crazygames'` or `budget: 'poki'`       |
| Stop the build when the game is too large      | `budget: { initial: '20 MB', onExceed: 'fail' }` |
| Less memory on the graphics card               | `models: { mode: 'full' }`                       |
| Pixel art or data in images                    | `textures: { data: '**/pixel/*.png' }`           |
| A mobile app, such as Capacitor                | `app: true`                                      |
| Smaller sounds in `public/` with the same name | `audio: { public: 'encode' }`                    |
| A decoder that a file from a server needs      | `offline: 'all'`                                 |
| Leave one kind of file alone                   | `video: false`, and the same for the others      |

Read [references/game.md](references/game.md) for every option, its type and default, and the environment variables. Do not guess option names: a wrong one stops the build. [references/how-it-works.md](references/how-it-works.md) explains the limits.

## Common mistakes

- Setting `textures.maxSize` for a 2D game. Sprites and sprite sheets would show another part of the image.
- Wondering about a warning that the start is not clear. Set `initial`.
- Copying decoders into `public/` by hand. The plugin puts those that the game needs into the build.
- Looking for smaller files in `vite dev`. They are only created in a build.
- Expecting less graphics memory from WebP or AVIF. Only KTX2 needs less, with `models: { mode: 'full' }`.

## Check the result

After a build, read the report: size, start, graphics memory and budget. Play the game from `vite preview` with an open network list. No file should come from another server.
