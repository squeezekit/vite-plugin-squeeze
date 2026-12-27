import { describe, expect, it } from 'vite-plus/test'
import { isData } from '../src/kind.ts'
import { draw, ground, normals, png, sky, sprite } from './drawing.ts'

describe('isData', () => {
  it('knows normal maps by their content', async () => {
    const map = await png(300, 300, normals)
    expect(await isData('rock.png', map)).toBe(true)
    expect(await isData('rock_normal.png', map)).toBe(true)
    // JPEG changes the length of the arrows a little.
    const lossy = await draw(300, 300, normals).jpeg({ quality: 60 }).toBuffer()
    expect(await isData('rock_nrm.jpg', lossy)).toBe(true)
  })

  it('does not take pictures for normal maps', async () => {
    expect(await isData('sky.png', await png(128, 128, sky))).toBe(false)
    expect(await isData('ground.png', await png(128, 128, ground))).toBe(false)
    expect(await isData('button-normal.png', await png(128, 128, sprite(128)))).toBe(false)
    expect(await isData('sky-normal.png', await png(128, 128, sky))).toBe(false)
    expect(await isData('blue.png', await png(8, 8, () => [128, 170, 235]))).toBe(false)
  })

  it.each([
    'rock_Roughness.png',
    'RockAmbientOcclusion.png',
    'rock-orm.jpg',
    'terrain/height2.png',
    'fog_mask.png',
    'lut.png',
    'perlinNoise.png',
    'font-msdf.png',
  ])('knows %s by its name', async (name) => {
    expect(await isData(name, await png(8, 8, ground))).toBe(true)
  })

  it.each(['metallica.png', 'normandy.png', 'armor.png', 'maskot.png', 'glossary.png'])(
    'does not take %s for numbers',
    async (name) => {
      expect(await isData(name, await png(64, 64, ground))).toBe(false)
    },
  )
})
