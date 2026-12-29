// Sound sprites: `import effects from './effects?sprite'`
/// <reference types="@squeezekit/vite-plugin-squeeze-audio/client" />
// Models that are far away: `import url from './robot.glb?url&far'`
/// <reference types="@squeezekit/vite-plugin-squeeze-3d/client" />

/** All images in a folder, as a few textures. It needs `squeezeGame()` in the Vite config. */
declare module '*?atlas' {
  /** One image of the folder. All numbers are pixels. */
  export interface AtlasFrame {
    /** The path of the image in the folder, such as `walk/01.png`. */
    filename: string
    /** Where it is on the page. */
    frame: { x: number; y: number; w: number; h: number }
    /** Always `false`, because not all engines can turn an image back. */
    rotated: boolean
    /** Whether the image lost its transparent edges. */
    trimmed: boolean
    /** Where the rest of a trimmed image was in the whole image. */
    spriteSourceSize: { x: number; y: number; w: number; h: number }
    /** The size of the whole image. */
    sourceSize: { w: number; h: number }
  }

  export interface AtlasMeta {
    /** The URL of the texture. */
    image: string
    format: string
    size: { w: number; h: number }
    /** Pixels for each point of the screen. It is 2 for a folder with `@2x` in its name. */
    scale: number
  }

  /** One texture, in the format of TexturePacker. Most engines can read it. */
  export interface AtlasPage {
    /** The URL of the texture. */
    image: string
    /** The images by their path in the folder, such as `walk/01.png`. */
    frames: Record<string, AtlasFrame>
    meta: AtlasMeta
  }

  export interface Atlas {
    /** Most folders fit on one page. Look at all of them, because your folder can grow. */
    pages: AtlasPage[]
    /** The same for `load.multiatlas()` of Phaser, which reads frames from a list. */
    textures: (AtlasMeta & { frames: AtlasFrame[] })[]
  }

  const atlas: Atlas
  export default atlas
}

/** The letters of a font, as a texture for sharp text at any size. It needs `squeezeGame()` in the Vite config. */
declare module '*?msdf' {
  /** One letter. All numbers are pixels of the texture. */
  export interface FontCharacter {
    /** Its Unicode number. */
    id: number
    index: number
    char: string
    /** Where it is on the page. */
    x: number
    y: number
    width: number
    height: number
    /** Where it starts, seen from the place of the letter in the line. */
    xoffset: number
    /** Where it starts, seen from the top of the line. */
    yoffset: number
    /** How far away the next letter is. */
    xadvance: number
    page: number
    chnl: number
  }

  /** A font in the JSON format of `msdf-bmfont-xml`, which many libraries read. */
  export interface TextFont {
    /** The URL of the texture. There is always one page. */
    pages: [string]
    info: {
      /** The name of the file. */
      face: string
      /** The size of the letters on the page. */
      size: number
      bold: number
      italic: number
      charset: string[]
      unicode: number
      stretchH: number
      smooth: number
      aa: number
      padding: [number, number, number, number]
      spacing: [number, number]
      outline: number
    }
    common: {
      /** From one line to the next one. */
      lineHeight: number
      /** From the top of a line to the line on which letters stand. */
      base: number
      scaleW: number
      scaleH: number
      pages: number
      packed: number
      alphaChnl: number
      redChnl: number
      greenChnl: number
      blueChnl: number
    }
    distanceField: { fieldType: 'msdf'; distanceRange: number }
    chars: FontCharacter[]
    /** Pairs of letters with another space between them, such as `AV`. */
    kernings: { first: number; second: number; amount: number }[]
    /** The same for PixiJS: `data` for `new BitmapFont()`, and `texture` for `Assets.load()`. */
    readonly pixi: {
      data: {
        fontFamily: string
        fontSize: number
        lineHeight: number
        baseLineOffset: number
        pages: { id: number; file: string }[]
        chars: Record<
          string,
          {
            id: number
            letter: string
            page: number
            x: number
            y: number
            width: number
            height: number
            xOffset: number
            yOffset: number
            xAdvance: number
            kerning: Record<string, number>
          }
        >
        distanceField: { type: 'msdf'; range: number }
      }
      texture: { resolution: number; scaleMode: 'linear'; autoGenerateMipmaps: boolean }
    }
    /** The same for PlayCanvas, as `data` of a font asset. */
    readonly playcanvas: Record<string, unknown>
  }

  const font: TextFont
  export default font
}

/** With settings, such as `./inter.ttf?size=64&msdf`. */
declare module '*&msdf' {
  export type { FontCharacter, TextFont } from 'any-font?msdf'
  export { default } from 'any-font?msdf'
}
