---
name: squeezekit-web
description: Set up, configure and debug squeezeWeb from @squeezekit/vite-plugin-squeeze, a Vite plugin that makes a whole website smaller at build time (images, fonts, videos, sounds, glTF models) with one line. Use it when a website or web app built with Vite or Vite+ is large or slow to load, has heavy images, fonts or videos, or uses several SqueezeKit plugins, and when the code mentions @squeezekit/vite-plugin-squeeze or squeezeWeb. For games, use the skill squeezekit-game.
---

# SqueezeKit for websites

`squeezeWeb()` from `@squeezekit/vite-plugin-squeeze` makes images, fonts, videos, sounds and glTF models smaller during `vite build`. The source code and the original files stay the same.

## Set it up

1. Check the requirements: Vite 8 or later (or Vite+) and Node.js 26 or later. Do not install it with an older Vite.
2. If the project is a game, or a site that contains one, use `squeezeGame()` from the same package instead. It makes pages smaller too.
3. Install it: `npm install -D @squeezekit/vite-plugin-squeeze`, or the same with the package manager of the project. Tell the user about the license: it is free for people and for companies with up to US $500,000 a year and up to 50 people, and larger companies need the [bundle license](https://github.com/squeezekit/vite-plugin-squeeze-images/blob/main/docs/license.md).
4. Add it to the Vite config, next to the plugins that are already there. The order does not matter.

   ```ts
   import { defineConfig } from 'vite'
   import { squeezeWeb } from '@squeezekit/vite-plugin-squeeze'

   export default defineConfig({
     plugins: [squeezeWeb()],
   })
   ```

5. Remove `squeezeImages()`, `squeezeFonts()`, `squeeze3D()`, `squeezeAudio()` and `squeezeVideo()` from the config if they are there. Move their options to `images`, `fonts`, `models`, `audio` and `video`.
6. If the site has videos or sounds, check ffmpeg with `ffmpeg -version`. If it is missing, ask the user to install it, for example with `brew install ffmpeg`.
7. Run the build, read the report and look at the pages. Compare them with `vite dev`, which uses the original files.

Start without options. The defaults suit most projects.

## Choose settings

| Goal                                               | Setting                                                     |
| -------------------------------------------------- | ----------------------------------------------------------- |
| Letters of some languages always in the first file | `fonts: { languages: ['tr', 'en'] }`                        |
| One file for each font                             | `fonts: { characters: 'all' }`                              |
| Only WebP images                                   | `images: { formats: ['webp'] }`                             |
| Smaller models, with a decoder                     | `models: { mode: 'small' }`                                 |
| Several qualities for a film (HLS)                 | `video: { videos: { '**/film.mp4': { streaming: true } } }` |
| Leave one kind of file alone                       | `video: false`, and the same for the others                 |
| A warning when a page is too large                 | `budget: '1 MB'`                                            |
| Stop the build when scripts are too large          | `budget: { scripts: '200 kB', onExceed: 'fail' }`           |
| See every file in the report                       | `report: 'verbose'`                                         |

Read [references/web.md](references/web.md) for every option, its type and default, and the environment variables. Do not guess option names: a wrong one stops the build.

## Common mistakes

- Using the single plugins in the same config. `squeezeWeb()` contains them.
- Writing `import squeezeWeb from`. There is no default export, so the braces are needed.
- Looking for smaller files in `vite dev`. They are only created in a build.
- Encoding all videos again on every build server. Keep `node_modules/.cache/squeezekit` between builds.

## Check the result

After a build, read the report: each part prints one line with the sizes before and after, and the last part shows what each page downloads. In apps with React, Vue or Svelte, the images of components are not in that number, so do not tell the user that it is the whole page. Choose a budget a little above the size of today, and ask before you use `onExceed: 'fail'`. Open the pages with `vite preview` and look at images, fonts and videos.
