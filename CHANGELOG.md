# Changelog

This project follows [Semantic Versioning](https://semver.org).

## 0.4.0

- Uses the new versions of all single plugins. Some of your files can change that stayed as they were before. These lists say what is new, and how to turn it off: [images](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/CHANGELOG.md), [fonts](https://github.com/squeezekit/vite-plugin-squeeze-fonts/blob/main/CHANGELOG.md), [3D models](https://github.com/squeezekit/vite-plugin-squeeze-3d/blob/main/CHANGELOG.md), [sounds](https://github.com/squeezekit/vite-plugin-squeeze-audio/blob/main/CHANGELOG.md) and [videos](https://github.com/squeezekit/vite-plugin-squeeze-video/blob/main/CHANGELOG.md)
- Games can import a folder as a texture atlas, with `import tiles from './sprites/tiles?atlas'`. It works with PixiJS, Phaser, three.js and other engines, and also in `vite dev`
- Games can import a font as an MSDF texture, with `import inter from './inter.ttf?msdf'`, for text that is sharp at any size. It works with PixiJS, three.js, Babylon.js and PlayCanvas, and also in `vite dev`
- Sound sprites work with `squeezeWeb()` and `squeezeGame()`, with `import effects from './effects?sprite'`. They also work when sounds are turned off, and the report counts their memory
- `squeezeGame()` knows avatars. The report shows what `.vrm` files need, and the build has the decoders for them
- `textures.smallScreens` in `squeezeGame()` adds `@1x` files for textures and sprite sheets in `public/` with `@2x` in their name
- Games can import `createProgress()` and `sizeOf()` from `@squeezekit/vite-plugin-squeeze/progress`, for a progress bar that knows how many bytes each file has
- `squeezeGame()` also changes files in the code of workers, for games that draw with `OffscreenCanvas`: textures, atlases, models, sounds, videos and decoders. `squeezeWeb()` does it for models, sounds and videos
- `squeezeGame()` makes KTX2 files smaller that scripts load or that are in `public/`. They keep every pixel, and only get packed better, with Zstandard
- The report knows how much memory KTX2 files with other formats, several layers or six sides need. Before, it counted each one like a single compressed texture
- `getSizes()` and `setSizes()` give a progress bar in a worker the sizes of the files
- Fixes games that open models in a worker. Before, a game with three.js there could stop with "setMeshoptDecoder must be called"
- The report counts files of workers once, with the names of the originals, and also lists other servers in their code. With `initial`, it says which workers are not a part of the start

## 0.3.0

The first version. It starts with 0.3.0, because all SqueezeKit packages start with the same number.

- `squeezeWeb()` makes images, fonts, videos, sounds and models of websites smaller, with one line
- `squeezeGame()` does the same for games, and also shrinks textures that scripts load
- Knows three.js, Babylon.js, PlayCanvas, PixiJS and PixiJS 3D
- Puts decoders into the build that engines load from a CDN
- Reports memory on the graphics card and memory for sounds
- Compares the size of a game with the rules of CrazyGames and Poki, or with your own numbers
- Shows what a visitor downloads when a page of a website opens, and compares it with your budget
