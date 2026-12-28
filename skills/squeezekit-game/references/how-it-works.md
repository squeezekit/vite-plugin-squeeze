# How `squeezeGame()` works

1. **Find the engine.** The plugin looks into your `package.json`. The report shows the engines that your code really imports.
2. **Shrink textures.** It sees PNG and JPEG files in imports, with `?url`, in `import.meta.glob`, in `new URL('./hero.png', import.meta.url)` and in `public/`. A new file is only used when it is smaller.
3. **Create atlases.** An import such as `./sprites/tiles?atlas` becomes one texture with all images of the folder. [More about atlases](atlas.md)
4. **Shrink the rest.** `squeeze3D()`, `squeezeImages()` and `squeezeFonts()` do their work with settings for games.
5. **Replace CDNs.** URLs of decoders in your engine, and in your own code, become URLs of files in the build.
6. **Write sizes.** If your game asks for them, the HTML file gets a list with the size of each file, for a [progress bar](progress-bar.md).
7. **Measure.** After everything is written, the plugin adds up sizes, looks at textures and models, and compares the result with your budget.

`vite dev` only creates atlases and sound sprites, because your code needs them. Atlases have the original pixels there. Everything else stays as it is.

## Colors and numbers

A normal map looks like a picture, but its colors are directions for light. A lossy format would make surfaces look dirty. The plugin keeps such textures exactly the same, as lossless WebP.

- It finds normal maps by their content.
- It finds others by words in their names, such as `rough`, `metal`, `orm`, `ao`, `height`, `mask`, `noise`, `lut` or `msdf`.
- Your own data, such as a level that code reads from an image, needs [`data`](game.md#textures).

Transparent pixels keep their colors, so sprites get no dark edges.

These files stay as they are: animated images, images with 16 bits, with a color profile other than sRGB or their own gamma, images that their metadata turns, and SVG files.

## Files in `public/`

Your code asks for them by name, so they keep it. `hero.png` then has WebP inside, and browsers and engines open it, because they look at the content. An image stays a real PNG when a page, a stylesheet, a web manifest or a `.gltf` file mentions it, or when it has a name such as `favicon` or `og`.

## Small screens

With [`smallScreens`](game.md#smaller-textures-for-small-screens), a build adds `hero@1x.png` for `hero@2x.png` in `public/`. It is made from your original, with the same rules as other textures. Each pixel is the average of four, which is what a graphics card shows when it draws the large file at half of its size.

- **Your own files win.** Nothing is created when there is a `hero@1x.png` or a `hero.png`. For PixiJS, both mean one pixel for each point.
- **An odd side is rounded up.** `hero@2x.png` with 101 pixels gets a small file with 51. On the screen, it is half a point larger, and the picture is not stretched.
- **Sprite sheets** get a JSON file and an image, also with several pages. PixiJS shows the same sizes, trims and borders with both.
- **All numbers of a sprite sheet have to be even.** With others, a sprite would show a part of its neighbors, so the sheet has no small version, and the report names the first number that is odd. In TexturePacker, a "Common divisor" of 2 for both directions and even numbers for the padding help.
- **Bitmap fonts and Spine atlases** have no small version, and neither have their images.

A player loads one of both files. The report counts the small ones for the size and the number of all files, but not for the start and the graphics memory.

## Files from other servers

| Engine     | What the plugin puts into the build                                        |
| ---------- | -------------------------------------------------------------------------- |
| three.js   | The Draco and Basis files for `setDecoderPath()` and `setTranscoderPath()` |
| Babylon.js | Draco, Meshopt, KTX2 and Basis, and what WebGPU needs                      |
| PlayCanvas | The Draco files in your own code                                           |
| PixiJS     | KTX2 and Basis                                                             |
| PixiJS 3D  | Draco                                                                      |

Files of jsDelivr and unpkg are replaced when you have the same version of the package installed. Everything else stays, and the report lists it. Imports such as `import 'https://esm.sh/…'` always stay.

Decoders are only added when a file in your project needs them, or when your own code has their URL. The search does not look into `node_modules`. If a file from there needs one, the build prints a warning.

## Graphics memory

A texture with 2048×2048 pixels needs 22 MB on the graphics card, no matter how small the PNG, WebP or AVIF file is. As KTX2 it needs 6 MB. PixiJS keeps no smaller versions of textures, so the same texture needs 17 MB there. The report adds up all textures and models, also those that your game never shows at the same time.

## Sounds

A sound that a script loads becomes one file that all of your browsers play. This is AAC as long as [`build.target`](https://vite.dev/config/build-options#build-target) contains Safari 17.4 or older, and Opus after that. An `<audio>` element gets both.

Games load many sounds by their name from `public/`. The plugin cannot change their names, so it leaves them alone and tells you how large they are. With `audio: { public: 'encode' }`, the files get AAC and keep their name. Web Audio looks at the content, so this works in Chrome and Safari. Try it in all browsers of your players.

The report shows how much memory your sounds need when Web Audio decodes all of them. One minute of stereo needs 23 MB, no matter how small the file is. Play long music with an `<audio>` element. In Howler, this is `html5: true`.

## Videos

A cutscene that a script loads becomes one H.264 file, because all browsers play it, and engines can use it as a texture. A `<video>` element gets AV1 too, and a smaller version for phones. Videos that a game loads by their name from `public/` only get their index at the front, so they start faster. With `video: { public: 'encode' }`, MP4 files become smaller and keep their name.

Videos take long to encode, but only once. The results are in `node_modules/.cache/squeezekit`. Keep this folder between builds, or a build server encodes everything again. While it works, it shows how far it is.

## Portals

These are the public rules that a build can check, read in December 2026.

| Portal     | Rules                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------ |
| CrazyGames | 50 MB before the game starts, 250 MB and 1500 files in total, relative paths. 20 MB for the mobile home page |
| Poki       | No files from other servers. There is no number for the size                                                 |

Read [CrazyGames](https://docs.crazygames.com/requirements/technical/) and [Poki](https://developers.poki.com/guide/requirements-quality) before you upload, because rules change. The plugin counts files without compression, and 1 MB is 1,000,000 bytes.

When the size of the start is not clear, the budget does not guess. It tells you to set [`initial`](game.md#initial).

## What to know

**Sprite sheets.** They become WebP like other textures. The positions in their JSON file stay right, as long as you do not set `maxSize`.

**Pixel art.** WebP can blur hard edges. Add such files to [`data`](game.md#textures), and they stay exact.

**Frameworks.** SvelteKit and others write their HTML after the build. The plugin knows the first files of SvelteKit. For others, it only says how large the start is at most.

**Workers.** Vite builds them separately. Textures and URLs in the code of a worker stay as they are, and [atlases](atlas.md#what-to-know) do not work there.

**Loose KTX2 files.** They stay as they are. So do fonts that scripts load, for example with `Assets.load('font.ttf')`.

**Time.** WebP is fast. The results are in the cache, so the next build is faster. On a build server, keep `node_modules/.cache/squeezekit` between builds.
