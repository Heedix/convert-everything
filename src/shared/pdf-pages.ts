export interface PageRange { first: number; last: number }

function formatRanges(ranges: PageRange[]) {
  return ranges.map(({ first, last }) => first === last ? String(first) : `${first}-${last}`).join(',')
}

export function parsePdfPageRanges(input: string, pageCount: number): PageRange[] {
  if (typeof input !== 'string' || !input.trim() || input.length > 2000) {
    throw new Error('Enter page numbers or ranges, such as 1–3, 5.')
  }
  const ranges = input.split(',').map(part => {
    const match = /^\s*([1-9]\d*)(?:\s*[-–]\s*([1-9]\d*))?\s*$/.exec(part)
    if (!match) throw new Error('Enter page numbers or ranges, such as 1–3, 5.')
    const first = Number(match[1])
    const last = Number(match[2] ?? match[1])
    if (first > pageCount || last > pageCount) throw new Error(`The PDF has ${pageCount} pages.`)
    if (last < first) throw new Error('Each range must start with its lowest page number.')
    return { first, last }
  })

  const ordered = [...ranges].sort((a, b) => a.first - b.first)
  for (let index = 1; index < ordered.length; index++) {
    if (ordered[index].first <= ordered[index - 1].last) throw new Error('Each page can appear only once.')
  }
  return ranges
}

export function pdfPageRanges(input: string, pageCount: number, remove = false): string {
  const ranges = parsePdfPageRanges(input, pageCount)
  if (!remove) return formatRanges(ranges)
  const remaining: PageRange[] = []
  let next = 1
  for (const range of ranges.sort((a, b) => a.first - b.first)) {
    if (range.first > next) remaining.push({ first: next, last: range.first - 1 })
    next = range.last + 1
  }
  if (next <= pageCount) remaining.push({ first: next, last: pageCount })
  if (!remaining.length) throw new Error('Leave at least one page in the PDF.')
  return formatRanges(remaining)
}

export function togglePdfPage(input: string, page: number, pageCount: number): string {
  const ranges = input.trim() ? parsePdfPageRanges(input, pageCount) : []
  const index = ranges.findIndex(range => page >= range.first && page <= range.last)
  if (index < 0) {
    const last = ranges.at(-1)
    if (last && last.last + 1 === page) last.last = page
    else ranges.push({ first: page, last: page })
  } else {
    const { first, last } = ranges[index]
    const replacement = []
    if (first < page) replacement.push({ first, last: page - 1 })
    if (page < last) replacement.push({ first: page + 1, last })
    ranges.splice(index, 1, ...replacement)
  }
  const selection = formatRanges(ranges)
  if (selection.length > 2000) throw new Error('Use page ranges to select that many pages.')
  return selection
}
