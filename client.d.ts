// Sound sprites: `import effects from './effects?sprite'`
/// <reference types="@squeezekit/vite-plugin-squeeze-audio/client" />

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
