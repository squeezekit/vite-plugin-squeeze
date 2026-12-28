# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- Games can import a folder as a texture atlas, with `import tiles from './sprites/tiles?atlas'`. It works with PixiJS, Phaser, three.js and other engines, and also in `vite dev`
- Sound sprites work with `squeezeWeb()` and `squeezeGame()`, with `import effects from './effects?sprite'`. They also work when sounds are turned off, and the report counts their memory
- `squeezeGame()` knows avatars. The report shows what `.vrm` files need, and the build has the decoders for them
- `textures.smallScreens` in `squeezeGame()` adds `@1x` files for textures and sprite sheets in `public/` with `@2x` in their name
- Games can import `createProgress()` and `sizeOf()` from `@squeezekit/vite-plugin-squeeze/progress`, for a progress bar that knows how many bytes each file has

## 0.3.0

The first version. It starts with 0.3.0, because all SqueezeKit packages start with the same number.

- `squeezeWeb()` makes images, fonts, videos, sounds and models of websites smaller, with one line
- `squeezeGame()` does the same for games, and also shrinks textures that scripts load
- Knows three.js, Babylon.js, PlayCanvas, PixiJS and PixiJS 3D
- Puts decoders into the build that engines load from a CDN
- Reports memory on the graphics card and memory for sounds
- Compares the size of a game with the rules of CrazyGames and Poki, or with your own numbers
- Shows what a visitor downloads when a page of a website opens, and compares it with your budget
