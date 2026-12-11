// Minimal server-side PDF report writer (§7 — report exports).
//
// Zero dependencies: assembles a valid PDF 1.4 document with the two
// built-in Type1 fonts (Helvetica / Helvetica-Bold, WinAnsi encoding) and
// a simple grid layout — enough for tabular accountability reports.
// The naira sign is not representable in WinAnsi, so monetary values are
// prefixed "NGN " in PDFs (the on-screen UI keeps the ₦ symbol).
const PAGE_W = 842 // A4 landscape
const PAGE_H = 595
const MARGIN = 36
const FONT = 'F1'
const FONT_BOLD = 'F2'

export type PdfTable = {
  title: string
  subtitle?: string
  columns: { label: string; width: number }[]
  rows: string[][]
  footer?: string
}

const esc = (s: string) =>
  s
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    // Drop anything outside WinAnsi-printable ASCII (emoji etc.)
    .replace(/[^\x20-\x7e]/g, '?')

// Approximate text width in points (Helvetica average advance ~0.5em).
const textWidth = (s: string, size: number) => s.length * size * 0.52

const fit = (s: string, size: number, max: number) => {
  if (textWidth(s, size) <= max) return s
  let out = s
  while (out.length > 1 && textWidth(out + '…', size) > max) out = out.slice(0, -1)
  return out + '…'
}

function pageContent(
  title: string,
  subtitle: string | undefined,
  columns: { label: string; width: number }[],
  rows: string[][],
  footer: string | undefined,
  pageNo: number,
  totalPages: number,
  isFirst: boolean
): string {
  const parts: string[] = []
  let y = PAGE_H - MARGIN
  const header = (text: string, size: number, bold = false, x = MARGIN) => {
    parts.push(`BT /${bold ? FONT_BOLD : FONT} ${size} Tf ${x} ${y} Td (${esc(text)}) Tj ET`)
  }
  if (isFirst) {
    y -= 14
    header(title, 16, true)
    if (subtitle) {
      y -= 16
      header(subtitle, 9)
    }
    y -= 6
    parts.push(
      `0.85 0.72 0.2 RG 1.5 w ${MARGIN} ${y} m ${PAGE_W - MARGIN} ${y} l S`
    )
  }
  y -= 18
  // Column headers
  parts.push(`0.13 0.16 0.35 rg`)
  let x = MARGIN
  for (const c of columns) {
    parts.push(`BT /${FONT_BOLD} 7.5 Tf ${x} ${y} Td (${esc(fit(c.label, 7.5, c.width))}) Tj ET`)
    x += c.width
  }
  parts.push(`0 g`)
  y -= 4
  parts.push(`0.8 0.8 0.8 RG 0.6 w ${MARGIN} ${y} m ${PAGE_W - MARGIN} ${y} l S`)
  y -= 12
  for (const row of rows) {
    x = MARGIN
    for (let i = 0; i < columns.length; i++) {
      const cell = row[i] ?? ''
      parts.push(
        `BT /${FONT} 7.5 Tf ${x} ${y} Td (${esc(fit(cell, 7.5, columns[i].width))}) Tj ET`
      )
      x += columns[i].width
    }
    y -= 12
    if (y < MARGIN + 24) break
  }
  // Footer line: page number + report footer note
  const fy = MARGIN - 12
  parts.push(
    `BT /${FONT} 7 Tf ${MARGIN} ${fy} Td (${esc(footer ?? '')}) Tj ET`
  )
  const pg = `Page ${pageNo} of ${totalPages}`
  const pw = textWidth(pg, 7)
  parts.push(
    `BT /${FONT} 7 Tf ${PAGE_W - MARGIN - pw} ${fy} Td (${esc(pg)}) Tj ET`
  )
  return parts.join('\n')
}

// Build the PDF as a Buffer. Rows are pre-split into pages by the caller
// chunking `rows`; here we paginate at ~34 rows per page.
export function buildReportPdf(table: PdfTable): Buffer {
  const rowsPerPage = 34
  const chunks: string[][][] = []
  for (let i = 0; i < table.rows.length; i += rowsPerPage) {
    chunks.push(table.rows.slice(i, i + rowsPerPage))
  }
  if (!chunks.length) chunks.push([]) // always at least one page
  const totalPages = chunks.length

  const objects: string[] = []
  const pageObjNums: number[] = []
  // Object numbering: 1 catalog, 2 pages, 3 font F1, 4 font F2, then per
  // page: content stream + page object.
  const firstPageObj = 5
  for (let i = 0; i < totalPages; i++) {
    pageObjNums.push(firstPageObj + i * 2 + 1)
  }

  objects.push(`<< /Type /Catalog /Pages 2 0 R >>`)
  objects.push(
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${totalPages} >>`
  )
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`)
  objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`)

  chunks.forEach((rows, i) => {
    const content = pageContent(
      table.title,
      table.subtitle,
      table.columns,
      rows,
      table.footer,
      i + 1,
      totalPages,
      i === 0
    )
    const contentNum = firstPageObj + i * 2
    const pageNum = contentNum + 1
    objects.push(
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`
    )
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
        `/Resources << /Font << /${FONT} 3 0 R /${FONT_BOLD} 4 0 R >> >> ` +
        `/Contents ${contentNum} 0 R >>`
    )
  })

  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'))
    pdf += `${idx + 1} 0 obj\n${body}\nendobj\n`
  })
  const xrefPos = Buffer.byteLength(pdf, 'latin1')
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, '0')} 00000 n \n`
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`
  return Buffer.from(pdf, 'latin1')
}

// CSV export (§7.12) — RFC 4180 quoting.
export function toCsv(columns: string[], rows: string[][]): string {
  const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  return (
    columns.map(cell).join(',') +
    '\n' +
    rows.map((r) => r.map((c) => cell(c ?? '')).join(',')).join('\n')
  )
}
