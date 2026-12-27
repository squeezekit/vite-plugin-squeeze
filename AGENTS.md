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

| File                 | Task                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------ |
| `src/index.ts`       | Entry. Exports both functions and their types                                              |
| `src/parts.ts`       | What both functions share: common options, defaults, and the plugins of the other packages |
| `src/web.ts`         | `squeezeWeb()` and its options                                                             |
| `src/weight.ts`      | What a visitor downloads when a page of a website opens                                    |
| `src/pages.ts`       | The report about pages, and their budget                                                   |
| `src/game.ts`        | `squeezeGame()`. Returns three Vite plugins, and those of the other packages               |
| `src/options.ts`     | Options of `squeezeGame()` with their editor documentation, defaults, checks, portals      |
| `src/engines.ts`     | What is known about each engine, and how a project shows which one it uses                 |
| `src/textures.ts`    | Makes the textures smaller that scripts load                                               |
| `src/kind.ts`        | Tells numbers for a shader and colors for people apart                                     |
| `src/png.ts`         | Finds PNG files that a new file would change                                               |
| `src/public.ts`      | Decides which images in `public/` belong to the game                                       |
| `src/offline.ts`     | Finds URLs of other servers in scripts, and replaces them                                  |
| `src/local-files.ts` | From a URL of a CDN to a file in a package                                                 |
| `src/needs.ts`       | Which decoders the files of a project need                                                 |
| `src/measure.ts`     | Sizes, the start of the game, and memory of textures, models and sounds                    |
| `src/budget.ts`      | Compares a build with its budget                                                           |
| `src/report.ts`      | What is printed after a build                                                              |
| `draco/`             | The Draco decoder for engines that bring none along, an unchanged copy                     |
| `playground/`        | A small game for each engine, built without and with the plugin                            |
| `context7.json`      | What Context7 tells AI assistants about the package                                        |
| `.claude-plugin/`    | Makes the skills a plugin for Claude. Its version has to match `package.json`              |

## Rules

- The license is BUSL-1.1, see [the license in simple words](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md). Do not call the project open source. Do not copy code from other projects, because company licenses are sold.
- Do not change the terms in `LICENSE` below the parameters. The Business Source License forbids it.
- The output must not grow because of this plugin, except for decoders that the game needs, and the small fallback fonts of `squeezeFonts()`.
- Never say that a game breaks a rule when the build cannot know it. Write a note instead.
- Leave a file as it is when something about it is unusual, and say why in the report.
- What several plugins need belongs into `@squeezekit/core`. What only models need belongs into the 3D package. To try a change in another package before its release, run `npm run build` in it and `npm install --no-save ../<folder>` here.
- Only add dependencies that are maintained and have a permissive license, such as MIT or Apache 2.0.
- Never delete files from the cache of a user.
- Write short sentences in simple English.

## Things that are easy to get wrong

- Workers of engines get the URLs of decoders, and a worker has another base. That is why every URL is made absolute with `location.href`.
- With an absolute `base`, `import.meta.ROLLUP_FILE_URL_…` is only a path, and `new URL('.', path)` throws an error.
- Decoders written with Emscripten contain `require("fs")`. They still work alone.
- The first page of a framework is not in the bundle. SvelteKit has an entry for each page, so "all entries" is not the start of a game.
- `button-normal.png` is a button, and a blue sky is as blue as a normal map. Check `test/kind.test.ts` before you change `src/kind.ts`.
- `squeeze3D()` connects the decoders for the files that it creates. This package only looks at the original files, or it would add them twice.
- Texture sizes in 2D engines come from the file. That is why `maxSize` is off.
- PixiJS can load `@pixi/3d`, and both are found then.
- A sound can be in the output twice, as Opus and as AAC. Browsers load one of them, so its memory counts once.
- Both functions can be in one config. Each plugin leaves the files alone that another instance created. `test/web.test.ts` checks this.
- `src/weight.ts` has to find the same files as a browser. Compare it with the network log of a page before you change how it reads HTML or CSS, with a window of 1440 x 900 and two pixels for each point. What reads HTML and CSS is in `@squeezekit/core/pages`, because the `squeezekit` command uses it too.
- `withImports()` also returns modules from other servers, which are not in the output.
- `concurrency` is not for videos. One video already uses most of the processor.
- Raise `VERSION` in `src/textures.ts` when the same options give other files.
- `sideEffects: false` in `package.json` also counts for files in this folder. The playground has its own `package.json`, or its pages would be empty.
- A browser that is in the background draws nothing. PlayCanvas then waits forever.

`docs/web.md` has to match `src/web.ts`, and `docs/game.md` has to match `src/options.ts`. `test/docs.test.ts` checks this, and also examples and links in the documents.
