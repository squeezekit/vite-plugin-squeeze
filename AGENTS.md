# Working on this repository

`@squeezekit/vite-plugin-squeeze` is the SqueezeKit bundle. `squeezeWeb()` makes websites smaller and `squeezeGame()` makes web games smaller. Both use the other SqueezeKit plugins. This file is for people and AI agents who change it. To use it, read [README.md](README.md).

## Commands

```bash
npm install
npm test                                     # all tests
npx vp test run test/textures.test.ts        # one file
npm run check                                # formatting, lint and types
npm run fix                                  # fix formatting and lint
npm run build                                # dist/, with tsdown
node playground/build.mjs                    # a small game in all engines, after npm run build
```

Run `npm run check` and `npm test` before you say that something is done. After changes to textures, decoders or engines, also open the pages of the playground, with WebGL and with `&webgpu`. `window.report` has the numbers. The server blocks all other servers for the games that the plugin built.

## Code

| File                  | Task                                                                                       |
| --------------------- | ------------------------------------------------------------------------------------------ |
| `src/index.ts`        | Entry. Exports both functions and their types                                              |
| `src/parts.ts`        | What both functions share: common options, defaults, and the plugins of the other packages |
| `src/web.ts`          | `squeezeWeb()` and its options                                                             |
| `src/weight.ts`       | What a visitor downloads when a page of a website opens                                    |
| `src/pages.ts`        | The report about pages, and their budget                                                   |
| `src/game.ts`         | `squeezeGame()`. Returns seven Vite plugins, and those of the other packages               |
| `src/options.ts`      | Options of `squeezeGame()` with their editor documentation, defaults, checks, portals      |
| `src/engines.ts`      | What is known about each engine, and how a project shows which one it uses                 |
| `src/textures.ts`     | Makes the textures smaller that scripts load                                               |
| `src/ktx2.ts`         | Packs KTX2 files again with Zstandard, and measures them                                   |
| `src/atlas.ts`        | `import tiles from './tiles?atlas'`: the plugin, the pages in the cache, and the code      |
| `src/sprites.ts`      | Reads the images of an atlas, cuts off transparent edges, and draws the pages              |
| `src/pack.ts`         | Finds a place for each rectangle on as few pages as possible                               |
| `src/msdf.ts`         | `import inter from './inter.ttf?msdf'`: the plugin, the settings, the texture and the code |
| `src/letters.ts`      | Reads the outlines, widths and kerning of a font, and the names for `characters`           |
| `src/field.ts`        | Joins the parts of a letter, and draws it as a distance field with three channels          |
| `client.d.ts`         | Types for `?atlas` and `?msdf`, published as it is                                         |
| `src/half.ts`         | Halves the width and height of a texture, for small screens                                |
| `src/small.ts`        | Decides which files in `public/` with `@2x` get one with `@1x`                             |
| `src/sheets.ts`       | Reads sprite sheets, and halves their numbers                                              |
| `src/progress.ts`     | Code for the game: `sizeOf()`, `createProgress()`, and the sizes for workers               |
| `src/list.ts`         | The names of files in the list of sizes. The game and the build use it                     |
| `src/sizes.ts`        | Decides which files a game can load, and writes their sizes into the HTML files            |
| `src/kind.ts`         | Tells numbers for a shader and colors for people apart                                     |
| `src/png.ts`          | Finds PNG files that a new file would change                                               |
| `src/public.ts`       | Decides which images in `public/` belong to the game                                       |
| `src/offline.ts`      | Finds URLs of other servers in scripts, and replaces them                                  |
| `src/local-files.ts`  | From a URL of a CDN to a file in a package                                                 |
| `src/needs.ts`        | Which decoders the files of a project need                                                 |
| `src/workers.ts`      | Adds plugins to the builds of workers, and remembers what only these builds know           |
| `src/worker-parts.ts` | Sounds and videos in workers. `squeeze3D()` does the same for models without help          |
| `src/measure.ts`      | Sizes, the start of the game, and memory of textures, models and sounds                    |
| `src/budget.ts`       | Compares a build with its budget                                                           |
| `src/report.ts`       | What is printed after a build                                                              |
| `draco/`              | The Draco decoder for engines that bring none along, an unchanged copy                     |
| `playground/`         | A small game for each engine, built without and with the plugin                            |
| `context7.json`       | What Context7 tells AI assistants about the package                                        |
| `.claude-plugin/`     | Makes the skills a plugin for Claude. Its version has to match `package.json`              |

## Rules

- The license is BUSL-1.1, see [the license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md). Do not call the project open source. Do not copy code from other projects, because company licenses are sold.
- Do not change the terms in `LICENSE` below the parameters. The Business Source License forbids it.
- The output must not grow because of this plugin, except for decoders that the game needs, the small fallback fonts of `squeezeFonts()`, and the `@1x` files of `textures.smallScreens`, which the user has to choose.
- Never say that a game breaks a rule when the build cannot know it. Write a note instead.
- Leave a file as it is when something about it is unusual, and say why in the report.
- What several plugins need belongs into `@squeezekit/core`. What only models need belongs into the 3D package. To try a change in another package before its release, run `npm run build` in it and `npm install --no-save ../<folder>` here.
- Only add dependencies that are maintained and have a permissive license, such as MIT or Apache 2.0.
- Never delete files from the cache of a user.
- Write short sentences in simple English.

## Things that are easy to get wrong

- Workers of engines get the URLs of decoders, and a worker has another base. That is why every URL is made absolute with `location.href`.
- Vite builds each worker alone, before the page is written. A plugin with state would count there twice, so workers get objects of `inWorker()`. They have the hooks of the plugins in the page, and only those that change code.
- `squeezeImages()` and `squeezeFonts()` must not run in workers. They leave marks in CSS and only replace them in `generateBundle`.
- In the bundle of the page, files of workers have no names and no originals. `workers.originalsOf()` knows them. Only use `originalFileNames` for files that cannot come from a worker.
- A worker with `?worker&inline` has no address. A URL of the build throws an error before its first line runs. That is why it gets no decoders, and an error for an atlas or a font.
- `squeeze3D()` adds its own plugins to workers. When it finds plugins there with its name or with `:worker` at the end, it does nothing. So never give the plugins of models to `inWorker()`.
- The code of an atlas for workers reads `devicePixelRatio` when the game uses the atlas, and not at the import. The one for the page must stay the same, or all games get new file names.
- With `vite build --watch`, Vite does not build a worker again for a new file in a folder. `rebuildWorkers()` tells `vite:worker` about it. It also keeps the old result of a worker that did not change, but the report starts from the beginning, so `askAgain()` collects its textures.
- Both plugins for workers have no `apply`, because `vite dev` needs atlases and sprites there with `experimental.bundledDev`.
- With an absolute `base`, `import.meta.ROLLUP_FILE_URL_…` is only a path, and `new URL('.', path)` throws an error.
- Decoders written with Emscripten contain `require("fs")`. They still work alone.
- The first page of a framework is not in the bundle. SvelteKit has an entry for each page, so "all entries" is not the start of a game.
- `button-normal.png` is a button, and a blue sky is as blue as a normal map. Check `test/kind.test.ts` before you change `src/kind.ts`.
- `squeeze3D()` connects the decoders for the files that it creates. This package only looks at the original files, or it would add them twice.
- Texture sizes in 2D engines come from the file. That is why `maxSize` is off.
- PixiJS can load `@pixi/3d`, and both are found then.
- PixiJS divides all numbers of a sprite sheet by `meta.scale`, but not `borders`. They are the same in the `@1x` and the `@2x` file. TexturePacker can write 1 as the `scale` of the `@2x` file, so it is halved and never set to 1.
- KTX2 files are only packed again, never encoded again. They already lost details. A file gets Zstandard only when `ktx2` in `src/engines.ts` has its format. Try each engine in a browser before you add one there, because an engine that opens a format without Zstandard could fail with it.
- PlayCanvas only opens KTX2 files whose metadata comes right after the description, and never one without metadata. `write()` in `src/ktx2.ts` takes care of that.
- Zstandard comes with Node.js, so its version is a part of the cache keys. Raise `KTX2_VERSION` when `src/ktx2.ts` gives other files.
- `encodeTexture()` cannot halve a sprite sheet. sharp looks at up to six pixels on each side, and those are other sprites. It also mixes in the black of transparent pixels. That is why `src/half.ts` does it.
- Players load `hero@1x.png` or `hero@2x.png`. `src/measure.ts` counts the small one as the large one for the start.
- The settings of `smallScreens` are not a part of the cache keys of other textures.
- Raise `HALF_VERSION` in `src/textures.ts` when `src/half.ts` gives other pixels.
- A sound can be in the output twice, as Opus and as AAC. Browsers load one of them, so its memory counts once.
- Both functions can be in one config. Each plugin leaves the files alone that another instance created. `test/web.test.ts` checks this.
- `src/weight.ts` has to find the same files as a browser. Compare it with the network log of a page before you change how it reads HTML or CSS, with a window of 1440 x 900 and two pixels for each point. What reads HTML and CSS is in `@squeezekit/core/pages`, because the `squeezekit` command uses it too.
- `withImports()` also returns modules from other servers, which are not in the output.
- `concurrency` is not for videos. One video already uses most of the processor.
- Raise `VERSION` in `src/textures.ts` when the same options give other files.
- Only PixiJS reads `meta.scale`. With `smallScreens`, it is 1 or 2, so the examples for Phaser and three.js divide by it.
- The names of sprites are the interface of an atlas. They are paths in the folder with the extension, or `hero.png` and `hero.webp` would be the same.
- Sprites have two own pixels around them and start at multiples of 4. In our test, a WebP page with other numbers showed neighbors, or was larger. Compare with `test/atlas.test.ts` and in PixiJS, Phaser and three.js before you change `BORDER` or `STEP`.
- Sprites are not rotated. It saves only 0.4 to 3% of the area, and three.js and Babylon.js cannot turn them back.
- Trimmed parts start at even numbers. Otherwise, the page for small screens would have half pixels.
- The name of a sprite says nothing about its kind. `arm.png` in an atlas is a picture, so only `textures.data` or the name of the whole folder make a page exact.
- The game downloads the lists of sprites. That is why the script has short lists, and `createAtlas` in `src/atlas.ts` makes the long format from them.
- The plugins for `?atlas` and `?msdf` have no `apply`. They also work in dev and with `SQUEEZEKIT_GAME_DISABLE`, because the code of a game does not run without its import.
- The texture of a font always goes through `textures.page(…, true)`. A loss, or another size, would move the outlines. `test/msdf.test.ts` compares each pixel.
- `src/field.ts` is our own code for the idea of the thesis of Viktor Chlumský. Do not copy anything from `msdfgen` or its ports.
- A pixel of a distance field is only wrong when the outline moves. The three channels are very different next to a corner, and this is right. `check()` compares the drawn letter with the real one.
- PixiJS rounds the space between letters to whole numbers, so `inter.pixi` counts in units that are eight times smaller. It also puts letters into the middle of the line. PlayCanvas counts in a size of 32, and needs a square place for each letter.
- `setDirection()` of `harfbuzzjs` needs `Direction.LTR`. With a string, there is no kerning and no error.
- TypeScript allows one `*` in the name of a module. That is why settings come before `msdf`.
- The script of a game has the places of all letters. `rowsOf()` in `src/msdf.ts` writes the kerning in a short form, because Roboto has 7,000 pairs.
- Raise `VERSION` in `src/msdf.ts` when the same font gives another texture or other numbers.
- `addWatchFile()` with a folder is right for a build. In dev, Vite would try to import the folder, so `server.watcher` gets it.
- Raise `VERSION` in `src/atlas.ts` when the same images give other pages, and `PAGE_VERSION` in `src/textures.ts` when the same page gives another file.
- `sideEffects: false` in `package.json` also counts for files in this folder. The playground has its own `package.json`, or its pages would be empty.
- A browser that is in the background draws nothing. PlayCanvas then waits forever.
- `src/progress.ts` becomes a part of games. Keep it tiny, import only `src/list.ts` there, and use nothing that needs Node.js. It is a separate entry in `tsdown.config.ts`, so it does not share a file with the plugin.
- The sizes must not go into a script. Its name has a hash that is final before the sizes are, so players would keep an old script with wrong numbers. That is why they are in the HTML file.
- The plugin finds out that a game needs the sizes by the text of `LIST_ID` in its scripts. It has to stay in one piece there.
- `game-sizes` has to be the last plugin with `generateBundle`, because the others still change files. Our own files with a fixed name, such as `@1x`, have to be in the list too.
- The numbers are the bytes on the disk. `fetch` and `XMLHttpRequest` count bytes after the browser unpacked them, so this is right for every server. `Content-Length` is not.
- `loaded()` leaves the last byte for `done()`. Otherwise the bar would be full before the engine has the file.

`docs/progress-bar.md` has an example for each engine. After changes there, run them in a browser, behind a server that compresses and sends no `Content-Length`.

`docs/atlas.md` has examples for PixiJS, Phaser and three.js. After changes there, run them in a browser too. Phaser is not installed here, so use a folder outside of this one.

`docs/msdf.md` has examples for PixiJS, three.js, Babylon.js and PlayCanvas. After changes there, or in `HELPER_CODE` of `src/msdf.ts`, run them in a browser, and compare them with the text of the browser. `@babylonjs/addons` and `three-msdf-text-utils` are not installed here.

`docs/web.md` has to match `src/web.ts`, and `docs/game.md` has to match `src/options.ts`. `test/docs.test.ts` checks this, and also examples and links in the documents.
