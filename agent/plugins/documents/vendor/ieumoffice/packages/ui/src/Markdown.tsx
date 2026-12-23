import { Fragment, memo, useMemo, type ReactNode } from 'react'

/**
 * Minimal dependency-free markdown for chat bubbles: paragraphs, ul/ol,
 * headings, pipe tables, fenced code, **bold**, *italic*, `inline code`.
 * Tolerates partial (streaming) input — anything unrecognized renders as
 * plain text.
 *
 * Markdown links stay literal text unless the host passes a nav (single `nav`
 * prop or a `navs` list) whose scheme the href carries — then they become
 * in-app navigation links. External URLs never turn into clickable links here.
 */

export interface MarkdownNav {
  /** href prefix that renders as an in-app navigation link (e.g. 'docnav://') */
  scheme: string
  onNavigate: (href: string) => void
}

export interface MarkdownImage {
  /** Resolve an image href from `![alt](href)`; return undefined to skip the image */
  resolve?: (href: string) => string | undefined
}

/** first nav whose scheme prefixes href; undefined keeps the link dead text */
function matchNav(navs: readonly MarkdownNav[], href: string): MarkdownNav | undefined {
  return navs.find((n) => href.startsWith(n.scheme))
}

// Hrefs may carry one level of balanced parens (sheet names like `Data (2)`
// arrive as sheetnav://Data%20(2)!B2), so the href cannot simply stop at ')'.
const HREF = /(?:[^\s()]|\([^\s()]*\))+/.source
const INLINE_RE = new RegExp(
  `(\`[^\`\\n]+\`|\\*\\*[^*\\n]+?\\*\\*|\\*[^*\\n]+?\\*|!\\[[^\\]\\n]*\\]\\(${HREF}\\)|\\[[^\\]\\n]+\\]\\(${HREF}\\))`,
  'g',
)
const LINK_RE = new RegExp(`^\\[([^\\]]+)\\]\\((${HREF})\\)$`)
const IMG_RE = new RegExp(`^!\\[([^\\]]*)\\]\\((${HREF})\\)$`)
const DOCUMENT_INLINE_RE = new RegExp(/~~[^~\n]+?~~/.source + '|' + INLINE_RE.source, 'g')
/** a whole line that is nothing but an image, the manual's figure syntax */
const IMG_LINE_RE = new RegExp(`^\\s*!\\[([^\\]]*)\\]\\((${HREF})\\)$`)

function renderInline(
  text: string,
  navs: readonly MarkdownNav[],
  images: MarkdownImage | undefined,
  documentMode: boolean,
): ReactNode[] {
  const out: ReactNode[] = []
  let last = 0
  let key = 0
  for (const m of text.matchAll(documentMode ? DOCUMENT_INLINE_RE : INLINE_RE)) {
    const i = m.index ?? 0
    if (i > last) out.push(text.slice(last, i))
    const tok = m[0] ?? ''
    if (tok.startsWith('`')) out.push(<code key={key++}>{tok.slice(1, -1)}</code>)
    else if (tok.startsWith('**')) out.push(<strong key={key++}>{tok.slice(2, -2)}</strong>)
    else if (tok.startsWith('~~')) out.push(<del key={key++}>{tok.slice(2, -2)}</del>)
    else if (tok.startsWith('![')) {
      // An image sharing a line with prose, a list step or a table cell — not
      // just a line of its own. parseBlocks only ever made a *whole* line an
      // image block, so anything with text around it reached this pass, and
      // this pass had no image case and printed the source. Without a resolver
      // — every chat panel passes none — the literal stands, which is exactly
      // what those panels rendered before.
      const img = IMG_RE.exec(tok)
      const src = img ? images?.resolve?.(img[2] ?? '') : undefined
      if (img && src) {
        out.push(
          <img key={key++} className="ai-md-img" src={src} alt={img[1] ?? ''} loading="lazy" />,
        )
      } else out.push(tok)
    } else if (tok.startsWith('[')) {
      const link = LINK_RE.exec(tok)
      const href = link?.[2] ?? ''
      const hit = link ? matchNav(navs, href) : undefined
      if (link && documentMode) {
        out.push(
          <span key={key++} className="ai-md-document-link">
            {renderInline(link[1] ?? '', [], images, true)}
          </span>,
        )
      } else if (link && hit) {
        out.push(
          <a
            key={key++}
            className="ai-md-nav"
            href={href}
            onClick={(e) => {
              e.preventDefault()
              hit.onNavigate(href)
            }}
          >
            {link[1]}
          </a>,
        )
      } else {
        out.push(tok) // non-nav links keep today's literal rendering
      }
    } else out.push(<em key={key++}>{tok.slice(1, -1)}</em>)
    last = i + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

type CellAlign = 'left' | 'center' | 'right' | undefined

type MdBlock =
  | { kind: 'p'; lines: string[] }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] }
  | { kind: 'h'; text: string; level: number }
  | { kind: 'table'; align: CellAlign[]; head: string[]; rows: string[][] }
  | { kind: 'code'; lines: string[] }
  | { kind: 'img'; alt: string; href: string }
  | { kind: 'quote'; blocks: MdBlock[] }
  | { kind: 'rule' }

const FENCE_RE = /^\s*(`{3,}|~{3,})/
const DELIM_CELL_RE = /^\s*:?-+:?\s*$/
const QUOTE_RE = /^ {0,3}>[ \t]?/
const RULE_RE = /^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/
const TASK_RE = /^\[([ xX])\](?:[ \t]+(.*))?$/

/** Splits a table row on pipes that are neither escaped nor inside inline code. */
function splitCells(line: string): string[] {
  const cells: string[] = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '\\' && line[i + 1] === '|') {
      cur += '|'
      i++
    } else if (ch === '`') {
      inCode = !inCode
      cur += ch
    } else if (ch === '|' && !inCode) {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  if (cells.length && !cells[0]?.trim()) cells.shift()
  if (cells.length && !cells[cells.length - 1]?.trim()) cells.pop()
  return cells.map((c) => c.trim())
}

function parseDelimiterRow(line: string): CellAlign[] | null {
  if (!line.includes('-')) return null
  const cells = splitCells(line)
  if (!cells.length || !cells.every((c) => DELIM_CELL_RE.test(c))) return null
  return cells.map((c) => {
    const l = c.startsWith(':')
    const r = c.endsWith(':')
    if (l && r) return 'center'
    if (r) return 'right'
    if (l) return 'left'
    return undefined
  })
}

function parseBlocks(text: string, documentMode: boolean, quoteDepth = 0): MdBlock[] {
  const blocks: MdBlock[] = []
  let cur: MdBlock | null = null
  const flush = (): void => {
    if (cur) {
      blocks.push(cur)
      cur = null
    }
  }
  const lines = text.split('\n')
  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx] ?? ''
    const line = raw.trimEnd()
    if (cur?.kind === 'code') {
      if (FENCE_RE.test(line)) flush()
      else cur.lines.push(raw)
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    // Standalone image line: ![alt](href) — the manual's figure syntax, and a
    // thing an AI reply can contain on its own. It is a *block* only when the
    // host can resolve it; see the render side, which falls back to the literal
    // text rather than dropping the line.
    const img = IMG_LINE_RE.exec(line)
    if (img) {
      flush()
      blocks.push({ kind: 'img', alt: img[1] ?? '', href: img[2] ?? '' })
      continue
    }
    if (FENCE_RE.test(line)) {
      flush()
      cur = { kind: 'code', lines: [] }
      continue
    }
    if (documentMode && quoteDepth < 2 && QUOTE_RE.test(line)) {
      flush()
      const quoted = [raw.replace(QUOTE_RE, '')]
      while (QUOTE_RE.test(lines[idx + 1] ?? '')) {
        idx++
        quoted.push(lines[idx]!.replace(QUOTE_RE, ''))
      }
      blocks.push({
        kind: 'quote',
        blocks: parseBlocks(quoted.join('\n'), documentMode, quoteDepth + 1),
      })
      continue
    }
    if (documentMode && RULE_RE.test(line)) {
      flush()
      blocks.push({ kind: 'rule' })
      continue
    }
    if (cur?.kind === 'table') {
      if (line.includes('|')) {
        const width = cur.head.length
        const cells = splitCells(line).slice(0, width)
        while (cells.length < width) cells.push('')
        cur.rows.push(cells)
        continue
      }
      flush()
    }
    if (line.includes('|')) {
      const align = parseDelimiterRow(lines[idx + 1] ?? '')
      if (align) {
        const head = splitCells(line)
        if (head.length === align.length) {
          flush()
          cur = { kind: 'table', align, head, rows: [] }
          idx++
          continue
        }
      }
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line)
    if (h) {
      flush()
      blocks.push({ kind: 'h', text: h[2] ?? '', level: (h[1] ?? '#').length })
      continue
    }
    const ul = /^\s*[-*•]\s+(.*)$/.exec(line)
    if (ul) {
      if (cur?.kind !== 'ul') {
        flush()
        cur = { kind: 'ul', items: [] }
      }
      cur.items.push(ul[1] ?? '')
      continue
    }
    const ol = /^\s*\d+[.、)]\s+(.*)$/.exec(line)
    if (ol) {
      if (cur?.kind !== 'ol') {
        flush()
        cur = { kind: 'ol', items: [] }
      }
      cur.items.push(ol[1] ?? '')
      continue
    }
    if (cur?.kind !== 'p') {
      flush()
      cur = { kind: 'p', lines: [] }
    }
    cur.lines.push(line)
  }
  flush()
  return blocks
}

function MarkdownView({
  text,
  nav,
  navs,
  images,
  mode = 'chat',
}: {
  text: string
  nav?: MarkdownNav
  navs?: readonly MarkdownNav[]
  images?: MarkdownImage
  mode?: 'chat' | 'document'
}): React.JSX.Element {
  // the legacy single nav rides along with the newer list; first scheme
  // match wins, and hosts never pass overlapping schemes anyway
  const navList: readonly MarkdownNav[] = nav ? [nav, ...(navs ?? [])] : (navs ?? [])
  // a chat re-renders its whole transcript; each reply is parsed once per text
  const documentMode = mode === 'document'
  const blocks = useMemo(() => parseBlocks(text, documentMode), [text, documentMode])
  const inline = (value: string) => renderInline(value, navList, images, documentMode)
  const renderBlocks = (items: MdBlock[]): ReactNode[] =>
    items.map((b, i) => {
      if (b.kind === 'quote') return <blockquote key={i}>{renderBlocks(b.blocks)}</blockquote>
      if (b.kind === 'rule') return <hr key={i} />
      if (b.kind === 'h') {
        // level class lets hosts scale heading sizes (chat keeps them equal;
        // the manual styles h2/h3 distinctly)
        return (
          <p key={i} className={`ai-md-h ai-md-h${b.level}`}>
            {inline(b.text)}
          </p>
        )
      }
      if (b.kind === 'img') {
        const src = images?.resolve?.(b.href)
        // No resolver, or one that misses: render the line as written. Six of
        // the AI panels pass no resolver at all, and swallowing a line
        // because a host cannot draw it loses whatever the model actually
        // said there.
        if (!src) return <p key={i}>{`![${b.alt}](${b.href})`}</p>
        return <img key={i} className="ai-md-img" src={src} alt={b.alt} loading="lazy" />
      }
      if (b.kind === 'ul' || b.kind === 'ol') {
        const items = b.items.map((it, j) => {
          const task = documentMode ? TASK_RE.exec(it) : null
          if (!task) return <li key={j}>{inline(it)}</li>
          return (
            <li key={j} className="ai-md-document-task">
              <label>
                <input type="checkbox" checked={task[1] !== ' '} disabled />
                <span>{inline(task[2] ?? '')}</span>
              </label>
            </li>
          )
        })
        return b.kind === 'ul' ? <ul key={i}>{items}</ul> : <ol key={i}>{items}</ol>
      }
      if (b.kind === 'code') {
        return (
          <pre key={i} className="ai-md-pre">
            <code>{b.lines.join('\n')}</code>
          </pre>
        )
      }
      if (b.kind === 'table') {
        const cellStyle = (j: number): React.CSSProperties | undefined =>
          b.align[j] ? { textAlign: b.align[j] } : undefined
        return (
          <div key={i} className="ai-md-table-wrap">
            <table className="ai-md-table">
              <thead>
                <tr>
                  {b.head.map((c, j) => (
                    <th key={j} style={cellStyle(j)}>
                      {inline(c)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((c, j) => (
                      <td key={j} style={cellStyle(j)}>
                        {inline(c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      }
      return (
        <p key={i}>
          {b.lines.map((ln, j) => (
            <Fragment key={j}>
              {j > 0 && <br />}
              {inline(ln)}
            </Fragment>
          ))}
        </p>
      )
    })
  return (
    <div className={documentMode ? 'ai-md ai-md-document' : 'ai-md'}>{renderBlocks(blocks)}</div>
  )
}

/** skips the render outright while the text and the props keep their identity */
export const Markdown = memo(MarkdownView)
