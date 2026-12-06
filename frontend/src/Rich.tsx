import { Fragment, type ReactNode } from 'react'

/**
 * Light formatting for assistant replies: bold, italic, code, headings, bullet and numbered
 * lists. Tables (which don't fit a phone) become one line per row. Built from React
 * elements, never raw HTML, so nothing in a reply can inject markup.
 */
export function Rich({ text }: { text: string }) {
  // Table rows keep their breaks (split per cell below); elsewhere a break is a new line.
  const lines = text.split('\n').flatMap((l) => (l.trim().startsWith('|') ? [l] : l.split(/<br\s*\/?>/i)))
  const blocks: ReactNode[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let header: string[] | null = null

  const flush = () => {
    if (!list) return
    const items = list.items.map((it, i) => <li key={i}>{inline(it)}</li>)
    blocks.push(list.ordered ? <ol key={blocks.length}>{items}</ol> : <ul key={blocks.length}>{items}</ul>)
    list = null
  }
  const push = (ordered: boolean, item: string) => {
    if (!list || list.ordered !== ordered) { flush(); list = { ordered, items: [] } }
    list.items.push(item)
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) { flush(); header = null; continue }
    if (line.startsWith('|')) {
      const cells = line.replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
      if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue // the |---|---| line
      if (!header) { header = cells; continue }
      // One table row becomes a bold title (first cell) and a bullet per item in the other cells.
      flush()
      blocks.push(<p key={blocks.length} className="rich-h">{inline(cells[0].replace(/<br\s*\/?>/gi, ' '))}</p>)
      cells.slice(1).forEach((cell, i) => {
        const who = (header?.[i + 1] || '').replace(/\(.*?\)/g, '').trim()
        cell.split(/<br\s*\/?>|•/i).map((x) => x.trim()).filter((x) => x && x !== '–' && x !== '-')
          .forEach((item) => push(false, who ? `${who}: ${item}` : item))
      })
      flush()
      continue
    }
    header = null
    const h = /^#{1,6}\s+(.*)$/.exec(line)
    if (h) { flush(); blocks.push(<p key={blocks.length} className="rich-h">{inline(h[1])}</p>); continue }
    const b = /^[-*•]\s+(.*)$/.exec(line)
    if (b) { push(false, b[1]); continue }
    const n = /^\d+[.)]\s+(.*)$/.exec(line)
    if (n) { push(true, n[1]); continue }
    flush()
    blocks.push(<p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <>{blocks}</>
}

function inline(s: string): ReactNode {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index))
    const t = m[0]
    if (t.startsWith('**') || t.startsWith('__')) out.push(<b key={m.index}>{t.slice(2, -2)}</b>)
    else if (t.startsWith('`')) out.push(<code key={m.index}>{t.slice(1, -1)}</code>)
    else out.push(<i key={m.index}>{t.slice(1, -1)}</i>)
    last = m.index + t.length
  }
  if (last < s.length) out.push(s.slice(last))
  return out.map((x, i) => <Fragment key={i}>{x}</Fragment>)
}
