# Sharp text at any size

Text on a canvas is usually an image. When it gets larger, or the camera comes closer, it looks blurry. An MSDF font is a texture that says for each pixel how far away the outline of a letter is. From that, the graphics card draws sharp letters at any size, also in 3D and while they move. `squeezeGame()` creates it from a normal font:

```ts
import inter from './fonts/inter.ttf?msdf'
```

There is no program to run and no website to visit. When you change the font, the letters follow, also in `vite dev`. The file can be TTF, OTF or WOFF2. It is a part of `squeezeGame()`, and `squeezeWeb()` does not have it. Nothing changes for fonts that you do not import with `?msdf`.

`inter` contains the URL of the texture and the places of all letters, in the JSON format of `msdf-bmfont-xml`. The space between pairs such as `AV` is in it too.

## When to use it

- **Use it** for text that grows, moves or turns, that players can zoom, or that is a part of a 3D scene. One texture is enough for all sizes, and changing a text such as a score costs almost nothing.
- **Do not use it** for menus and long texts that always have the same size. A normal font is a smaller file, and HTML, or `Text` in PixiJS, can show all characters of the world.

A texture is larger than the font. Roboto as WOFF2 has 63 kB, and [its letters](#sizes) have between 69 and 228 kB.

## TypeScript

Add this line to `src/vite-env.d.ts`, or to any other `.d.ts` file of your project:

```ts
/// <reference types="@squeezekit/vite-plugin-squeeze/client" />
```

`msdf` has to come last in the import. TypeScript does not know the others.

## PixiJS

```ts
import { Assets, BitmapFont, BitmapText, Cache } from 'pixi.js'
import inter from './fonts/inter.ttf?msdf'

const { data, texture } = inter.pixi
const page = await Assets.load({ src: inter.pages[0], data: texture })
Cache.set('Inter-bitmap', new BitmapFont({ data, textures: [page] }))

const score = new BitmapText({
  text: 'Şampiyon: 1200',
  style: { fontFamily: 'Inter', fontSize: 40, fill: '#ffffff' },
})
```

The name before `-bitmap` is the one for `fontFamily`. `inter.pixi` has the same letters with other numbers, because PixiJS rounds the space between letters.

## three.js

three.js cannot do this alone. The package [`three-msdf-text-utils`](https://github.com/leochocolat/three-msdf-text-utils) reads our format:

```ts
import { DoubleSide, LinearFilter, Mesh, TextureLoader } from 'three'
import { MSDFTextGeometry, MSDFTextMaterial } from 'three-msdf-text-utils'
import inter from './fonts/inter.ttf?msdf'

const page = await new TextureLoader().loadAsync(inter.pages[0])
// Smaller versions of the texture would mix letters that are next to each other.
page.generateMipmaps = false
page.minFilter = LinearFilter

/** `size` is the height of a line in your scene. */
export function createText(text: string, size: number): Mesh {
  const material = new MSDFTextMaterial()
  material.uniforms.uMap.value = page
  material.side = DoubleSide
  const mesh = new Mesh(new MSDFTextGeometry({ text, font: inter }), material)
  const scale = size / inter.info.size
  // In this format, y goes down.
  mesh.scale.set(scale, -scale, scale)
  return mesh
}
```

For `WebGPURenderer`, use `MSDFTextNodeMaterial` from `three-msdf-text-utils/webgpu`. We did not test that one.

[`troika-three-text`](https://github.com/protectwise/troika) also draws sharp text. It creates its own textures in the browser of the player, so give it the font itself and not this import.

## Babylon.js

```ts
import { Matrix } from '@babylonjs/core/Maths/math.vector'
import { FontAsset, TextRenderer } from '@babylonjs/addons/msdfText'
import inter from './fonts/inter.ttf?msdf'

const font = new FontAsset(JSON.stringify(inter), inter.pages[0], scene)
const text = await TextRenderer.CreateTextRendererAsync(font, engine)
// One unit is the height of a line.
text.addParagraph('Şampiyon: 1200', { letterSpacing: 0 }, Matrix.Translation(0, 2, 0))

scene.onAfterRenderObservable.add(() => {
  text.render(camera.getViewMatrix(), camera.getProjectionMatrix())
})
```

Without `letterSpacing: 0`, Babylon.js adds some space after each letter. Text that is much smaller than on the texture looks thin there.

## PlayCanvas

```ts
import * as pc from 'playcanvas'
import inter from './fonts/inter.ttf?msdf'

const font = new pc.Asset('Inter', 'font', { url: inter.pages[0] }, inter.playcanvas)
app.assets.add(font)
app.assets.load(font)

const text = new pc.Entity()
screen.addChild(text)
text.addComponent('element', {
  type: 'text',
  fontAsset: font,
  text: 'Şampiyon: 1200',
  fontSize: 40,
  anchor: new pc.Vec4(0.5, 0.5, 0.5, 0.5),
  pivot: new pc.Vec2(0.5, 0.5),
})
```

`screen` is an entity with a screen component. Without one, the text is an object in your scene, and `fontSize` counts in its units.

PlayCanvas needs a square place for each letter, so its texture is larger. The plugin only does this when it finds PlayCanvas in your `package.json`, or in the option [`engine`](game.md#engine).

## Other engines

Phaser 4, Excalibur and KAPLAY draw bitmap fonts, but none of them can read distances from a texture. Use their normal text there. If you write your own shader, this is all it needs:

```glsl
vec3 color = texture2D(page, uv).rgb;
float middle = max(min(color.r, color.g), min(max(color.r, color.g), color.b));
// "range" is inter.distanceField.distanceRange, and "pageSize" is common.scaleW and common.scaleH.
vec2 pixels = 1.0 / fwidth(uv);
float sharpness = max(0.5 * dot(vec2(range) / pageSize, pixels), 1.0);
float opacity = clamp((middle - 0.5) * sharpness + 0.5, 0.0, 1.0);
```

## Settings

They are a part of the import, before `msdf`:

```ts
import title from './fonts/inter.ttf?weight=800&characters=ascii&size=96&msdf'
```

| Setting      | Default           | What it does                                                                                         |
| ------------ | ----------------- | ---------------------------------------------------------------------------------------------------- |
| `characters` | `latin`           | Which characters are on the texture. [The names](#characters) can be combined, as in `latin,greek`   |
| `text`       | none              | Single characters, as in `text=0123456789:`. Together with `characters`, it adds them                |
| `size`       | `48`              | The size of the letters on the texture, from 16 to 256 pixels. This is not the size in your game     |
| `range`      | `size` / 8        | How many pixels around an outline have a distance. More is only useful for wide outlines and shadows |
| `weight`     | that of the file  | The weight of a variable font, such as `700`                                                         |
| `wdth`, …    | those of the file | Any other axis of a variable font, by its name with four letters                                     |

Write `&`, `%` and `#` in `text` as `%26`, `%25` and `%23`. A space is always there.

Import the same font twice, with other settings, when you need two weights.

### Characters

| Name          | What it has                                                                                                          |
| ------------- | -------------------------------------------------------------------------------------------------------------------- |
| `latin`       | The languages of Europe with Latin letters, Turkish and Azerbaijani, digits, and signs such as `₺`, `€`, `“` and `…` |
| `ascii`       | English letters, digits and signs                                                                                    |
| `vietnamese`  | What Vietnamese needs. Add `latin`                                                                                   |
| `greek`       | Modern Greek                                                                                                         |
| `cyrillic`    | Russian, Ukrainian, Belarusian, Bulgarian, Serbian and Macedonian                                                    |
| `all`         | Everything in the font                                                                                               |
| `U+0400-04FF` | A range, or a single character such as `U+2605`                                                                      |

A game in English and Turkish only needs `?characters=ascii&text=ÇĞİÖŞÜçğıöşü&msdf`. Remember names: players write them with the letters of their own language.

## Characters that are missing

An engine leaves out a letter that is not on the texture, or shows a box. This is how you prevent it:

- **The report of a build** names all characters that the font itself does not have. When you chose them with `characters` or `text`, it is a warning.
- **Complete files.** Packages such as `@fontsource/inter` divide a font into one file for each alphabet. `inter-latin-…` has no `Ş` or `ğ`. Download the complete TTF or OTF file of the font.
- **Text of players.** Letters such as `ğ` can also be two characters, a `g` and a sign. `name.normalize()` makes one of them. For names with other characters, use a text of the browser:

```ts
const letters = new Set(inter.chars.map(({ char }) => char))
const canDraw = (text: string): boolean => Array.from(text).every((char) => letters.has(char))

const name = player.name.normalize()
const style = { fontFamily: canDraw(name) ? 'Inter' : 'sans-serif', fontSize: 24, fill: '#ffffff' }
const label = canDraw(name) ? new BitmapText({ text: name, style }) : new Text({ text: name, style })
```

Arabic, Hindi and other languages join their letters. Engines put single letters next to each other, so these texts look wrong. The plugin warns about them. Draw them with the browser. Emoji have colors, and an MSDF font has none.

## Sizes

Measured with Roboto. The memory is without smaller versions of the texture.

| Setting                           | Characters | Texture    | File     | Places of the letters, gzip |
| --------------------------------- | ---------- | ---------- | -------- | --------------------------- |
| `characters=ascii`                | 95         | 272 x 440  | 68.6 kB  | 3 kB                        |
| `characters=ascii&size=96`        | 95         | 752 x 576  | 142.7 kB | 3 kB                        |
| `size=32`                         | 342        | 404 x 556  | 150.1 kB | 6 kB                        |
| The defaults                      | 342        | 540 x 868  | 228.0 kB | 6 kB                        |
| `size=64`                         | 342        | 760 x 1048 | 310.0 kB | 6 kB                        |
| `characters=latin,greek,cyrillic` | 514        | 780 x 840  | 324.7 kB | 10 kB                       |

The size in your game does not matter for the file. The defaults need 1.9 MB of graphics memory, for all sizes together.

## What the plugin does

- **Corners stay sharp.** The three colors of the texture hold different sides of a corner.
- **Parts that overlap.** Letters of variable fonts are often drawn from several parts. The plugin joins them first, so no lines are inside of a letter.
- **Mistakes are repaired.** Each letter is compared with its real outline. Where the three colors do not fit together, other ones are tried.
- **The texture is exact.** It is a WebP file without any loss, whatever the options for [`textures`](game.md#textures) say, because a loss would move the outlines. It gets no version for small screens.
- **One texture.** All letters have to fit on a texture with 4096 x 4096 pixels, or [`textures.maxSize`](game.md#textures) if it is smaller. If they do not fit, the build stops and says so.
- **Same font, same files.** The result is in the cache, and it is the same on each computer. Creating the default letters takes a few seconds, once.

We compared text in six sizes from 12 to 140 pixels with the text of the browser, in Edge. In PixiJS and PlayCanvas, the lines were equally long, to a tenth of a pixel. We also compared the letters of Roboto with those that `msdf-bmfont-xml` creates with the same size and range. Ours were closer to the real outlines at all sizes.

## What to know

**Thin lines.** A line that is much thinner than a pixel of the texture gets gaps. This happens with elegant fonts for large titles. The plugin measures it and warns. Use a larger `size`, or a heavier `weight`.

**Close parts.** When less than a pixel is between two parts, such as an `O` and its accent in Impact, they can touch in large text. A `size` of 96 helps.

**Small text.** At 12 pixels, the text is easy to read, but its lines are a little less even than those of the browser.

**Licenses.** The texture contains the letters of the font, so its license has to allow this, like for a web font. The plugin warns when the font itself says that it cannot be embedded.

**Workers.** The import works there too, except in a worker with `?worker&inline`. [More about workers](how-it-works.md#games-in-a-worker)

**Progress bars.** Use the URL of the texture: `sizeOf(inter.pages[0])`. [More about progress bars](progress-bar.md)

**`SQUEEZEKIT_GAME_DISABLE`.** The letters are still there, because your code needs them. The texture is a PNG file then.

**Tests.** Vitest reads your Vite config, so the import works there too. Other tools do not know `?msdf`.
