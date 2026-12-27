import { describe, expect, it } from 'vite-plus/test'
import { fixture, page } from './helpers.ts'
import { video } from './media.ts'

const files = {
  'index.html': page('/main.js', '<video src="/trailer.mp4" controls></video>'),
  'main.js': `import intro from './intro.mp4'\nconst video = document.createElement('video')\nvideo.src = intro`,
  'trailer.mp4': video(320, 180),
  'intro.mp4': video(240, 136),
}

describe('videos', () => {
  it('get smaller: two formats for elements, and one file that all browsers play for scripts', async () => {
    const { build, messages } = await fixture(files, { concurrency: 4 })
    const { files: names, read, text } = await build()
    const videos = names.filter((name) => name.endsWith('.mp4'))
    expect(videos.map((name) => name.replace(/-[\w-]{8}\./, '.')).toSorted()).toEqual([
      'assets/intro.mp4',
      'assets/trailer.mp4',
      'assets/trailer.mp4',
    ])
    const intro = await read(/intro/)
    expect(intro.length).toBeLessThan(files['intro.mp4'].length / 2)
    expect(intro.includes('avc1')).toBe(true)
    const html = await text('index.html')
    expect(html.match(/<source [^>]*type="[^"]*(?:av01|avc1)/g)).toHaveLength(2)
    expect(html).toMatch(/poster="[^"]+\.webp"/)
    expect(messages.join('\n')).toMatch(/squeeze-video\] 2 videos, /)
  })

  it('stay as they are when they are turned off', async () => {
    const { build, messages } = await fixture(files, { video: false })
    const { read } = await build()
    expect((await read(/intro/)).equals(files['intro.mp4'])).toBe(true)
    expect(messages.join('\n')).not.toContain('squeeze-video')
  })
})
