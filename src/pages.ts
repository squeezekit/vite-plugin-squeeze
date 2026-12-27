import { count, formatBytes, type Messages, type ReportLevel } from '@squeezekit/core'
import type { WebBudget } from './web.ts'
import type { Kind, PageWeight } from './weight.ts'

const TITLES: Record<Kind, string> = {
  html: 'HTML',
  scripts: 'scripts',
  styles: 'styles',
  fonts: 'fonts',
  images: 'images',
  media: 'media',
  others: 'others',
}

const titleOf = ({ name }: PageWeight): string => name || 'every page'

/** Limits that pages break, as full sentences with the files that weigh most. */
export function checkPages({ limits }: WebBudget, pages: readonly PageWeight[]): string[] {
  return pages.flatMap((page) =>
    limits.flatMap(([limit, most]) => {
      const bytes = limit === 'page' ? page.total : page.kinds[limit]
      if (bytes <= most) return []
      const files = page.files.filter(({ kind }) => limit === 'page' || kind === limit).slice(0, 3)
      const what = limit === 'page' ? '' : ` of ${TITLES[limit]}`
      return [
        `${titleOf(page)} loads ${formatBytes(bytes)}${what}, and the budget is ${formatBytes(most)}. ` +
          `Largest: ${files.map((file) => `${file.name} (${formatBytes(file.bytes)})`).join(', ')}`,
      ]
    }),
  )
}

/** Prints what the pages of a build weigh. `problems` is only there with a budget. */
export function printPages(
  messages: Messages,
  level: ReportLevel,
  pages: readonly PageWeight[],
  problems: readonly string[] | undefined,
): void {
  if (pages.length === 0) {
    if (problems)
      messages.warn('The build writes no HTML file, so nobody can compare its pages with the budget.')
    return
  }
  if (level === false) return
  const verbose = level === 'verbose'
  const [largest] = pages
  const lines = [
    largest!.name
      ? `${count(pages.length, 'page')}, a new visitor downloads ${pages.length > 1 ? 'at most ' : ''}${formatBytes(largest!.total)}`
      : `every page starts with ${formatBytes(largest!.total)}`,
  ]
  for (const page of verbose ? pages : pages.slice(0, 3)) {
    const kinds = (Object.keys(TITLES) as Kind[]).filter((kind) => page.kinds[kind] > 0)
    const parts = kinds.map((kind) => `${TITLES[kind]} ${formatBytes(page.kinds[kind])}`)
    lines.push(`  ${titleOf(page)}  ${formatBytes(page.total)}: ${parts.join(', ')}`)
    if (verbose) for (const { name, bytes } of page.files) lines.push(`    ${name}  ${formatBytes(bytes)}`)
    if (page.elsewhere.length > 0) {
      const urls = verbose || page.elsewhere.length < 3 ? `: ${page.elsewhere.join(', ')}` : ''
      lines.push(`    and ${count(page.elsewhere.length, 'file')} from other servers, not counted${urls}`)
    }
  }
  const unsure = pages.some(({ empty }) => empty)
  if (unsure) lines.push('  Scripts create the content, so images that they show are not counted')
  if (problems) {
    const fits = unsure ? 'fits, as far as the build knows' : 'fits'
    lines.push(`  Budget  ${problems.length > 0 ? count(problems.length, 'problem') : fits}`)
  }
  messages.info(lines.join('\n'))
}
