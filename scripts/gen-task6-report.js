// CAMPUSRIDE Task 6 implementation report (spec §10) — English, R1 cover.
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, Header, Footer,
  AlignmentType, HeadingLevel, PageNumber, BorderStyle, WidthType, ShadingType,
  TableLayoutType, SectionType,
} = require('docx')
const fs = require('fs')

// ---------- palette (RunDrive navy + yellow) ----------
const P = {
  bg: '0B1F3A', titleColor: 'FFFFFF', subtitleColor: 'C9D4E5', metaColor: 'E8EDF5',
  accent: 'FFC72C', footerColor: '8FA1BC',
  primary: '0B1F3A', body: '222E3F', secondary: '506070', ok: '1C7A3D',
}

const NB = { style: BorderStyle.NONE, size: 0, color: 'auto' }
const noBorders = { top: NB, bottom: NB, left: NB, right: NB }
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB }

// ---------- cover helpers (from design-system.md) ----------
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title]
  const breakAfter = new Set([...'\uFF0C\u3002\u3001\uFF1B\uFF1A\uFF01\uFF1F', ...'\u7684\u4E0E\u548C\u53CA\u4E4B\u5728\u4E8E\u4E3A', ...'-_\u2014\u2013\u00B7/', ...' \t'])
  const lines = []
  let remaining = title
  while (remaining.length > charsPerLine) {
    let breakAt = -1
    for (let i = charsPerLine; i >= Math.floor(charsPerLine * 0.6); i--) {
      if (i < remaining.length && breakAfter.has(remaining[i - 1])) { breakAt = i; break }
    }
    if (breakAt === -1) {
      const limit = Math.min(remaining.length, Math.ceil(charsPerLine * 1.3))
      for (let i = charsPerLine + 1; i < limit; i++) {
        if (breakAfter.has(remaining[i - 1])) { breakAt = i; break }
      }
    }
    if (breakAt === -1) {
      breakAt = charsPerLine
      const prevChar = remaining[breakAt - 1], nextChar = remaining[breakAt]
      if (prevChar && nextChar && !breakAfter.has(prevChar) && !breakAfter.has(nextChar) &&
          /[\u4e00-\u9fff]/.test(prevChar) && /[\u4e00-\u9fff]/.test(nextChar)) breakAt -= 1
    }
    lines.push(remaining.slice(0, breakAt).trim())
    remaining = remaining.slice(breakAt).trim()
  }
  if (remaining) lines.push(remaining)
  if (lines.length > 1 && lines[lines.length - 1].length <= 2) {
    const last = lines.pop()
    lines[lines.length - 1] += last
  }
  return lines
}
function calcTitleLayout(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  const charsPerLine = (pt) => Math.floor(maxWidthTwips / (pt * 20))
  let titlePt = preferredPt, lines
  while (titlePt >= minPt) {
    const cpl = charsPerLine(titlePt)
    if (cpl < 2) { titlePt -= 2; continue }
    lines = splitTitleLines(title, cpl)
    if (lines.length <= 3) break
    titlePt -= 2
  }
  if (!lines || lines.length > 3) { lines = splitTitleLines(title, charsPerLine(minPt)); titlePt = minPt }
  return { titlePt, titleLines: lines }
}
function calcCoverSpacing(params) {
  const { titleLineCount = 1, titlePt = 36, hasSubtitle = false, hasEnglishLabel = false,
    metaLineCount = 0, fixedHeight = 800, pageHeight = 16838, marginTop = 0, marginBottom = 0 } = params
  const SAFETY = 1200
  const usableHeight = pageHeight - marginTop - marginBottom - SAFETY
  const titleHeight = titleLineCount * (titlePt * 23 + 200)
  const subtitleHeight = hasSubtitle ? (12 * 23 + 600) : 0
  const englishLabelHeight = hasEnglishLabel ? (9 * 23 + 600) : 0
  const metaHeight = metaLineCount * (10 * 23 + 100)
  const implicitParaHeight = 3 * 300
  const contentHeight = titleHeight + subtitleHeight + englishLabelHeight + metaHeight + fixedHeight + implicitParaHeight
  const safeRemaining = Math.max(usableHeight - contentHeight, 400)
  const FOOTER_MIN = 800
  const rawTop = Math.floor(safeRemaining * 0.45)
  const rawBottom = Math.floor(safeRemaining * 0.45)
  const bottomSpacing = Math.max(rawBottom, FOOTER_MIN)
  const topSpacing = Math.max(rawTop - Math.max(0, FOOTER_MIN - rawBottom), 400)
  return { topSpacing, midSpacing: Math.max(safeRemaining - topSpacing - bottomSpacing, 0), bottomSpacing }
}
function buildCoverR1(config) {
  const PAL = config.palette
  const padL = 1200, padR = 800
  const availableWidth = 11906 - padL - padR - 300
  const { titlePt, titleLines } = calcTitleLayout(config.title, availableWidth, 40, 24)
  const titleSize = titlePt * 2
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt,
    hasSubtitle: !!config.subtitle, hasEnglishLabel: !!config.englishLabel,
    metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  })
  const accentLeft = { style: BorderStyle.SINGLE, size: 8, color: PAL.accent, space: 12 }
  const children = []
  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }))
  if (config.englishLabel) {
    children.push(new Paragraph({
      indent: { left: padL, right: padR }, spacing: { after: 500 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: PAL.accent, space: 8 } },
      children: [new TextRun({ text: config.englishLabel.split('').join('  '), size: 18, color: PAL.accent, font: { ascii: 'Calibri', eastAsia: 'SimHei' }, characterSpacing: 40 })],
    }))
  }
  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      indent: { left: padL },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: 'atLeast' },
      children: [new TextRun({ text: titleLines[i], size: titleSize, bold: true, color: PAL.titleColor, font: { eastAsia: 'SimHei', ascii: 'Arial' } })],
    }))
  }
  if (config.subtitle) {
    children.push(new Paragraph({
      indent: { left: padL }, spacing: { after: 800 },
      children: [new TextRun({ text: config.subtitle, size: 24, color: PAL.subtitleColor, font: { eastAsia: 'Microsoft YaHei', ascii: 'Arial' } })],
    }))
  }
  for (const line of (config.metaLines || [])) {
    children.push(new Paragraph({
      indent: { left: padL + 200 }, spacing: { after: 80 },
      border: { left: accentLeft },
      children: [new TextRun({ text: line, size: 24, color: PAL.metaColor, font: { eastAsia: 'Microsoft YaHei', ascii: 'Calibri' } })],
    }))
  }
  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }))
  children.push(new Paragraph({
    indent: { left: padL, right: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: PAL.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerLeft || '', size: 16, color: PAL.footerColor, font: { ascii: 'Arial' } }),
      new TextRun({ text: '                                        ' }),
      new TextRun({ text: config.footerRight || '', size: 16, color: PAL.footerColor, font: { ascii: 'Arial' } }),
    ],
  }))
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: 'exact' },
      children: [new TableCell({ shading: { type: ShadingType.CLEAR, fill: PAL.bg }, borders: noBorders, children })],
    })],
  })]
}

// ---------- body helpers ----------
const heading = (text, level) => new Paragraph({
  heading: level,
  spacing: { before: level === HeadingLevel.HEADING_1 ? 360 : 240, after: 120 },
  children: [new TextRun({ text, bold: true, color: P.primary, font: { ascii: 'Calibri', eastAsia: 'SimHei' } })],
})
const body = (text, opts = {}) => new Paragraph({
  alignment: AlignmentType.JUSTIFIED,
  spacing: { line: 312, after: 80 },
  children: [new TextRun({ text, size: 22, color: P.body, ...opts })],
})
const bullet = (text, bold0) => new Paragraph({
  alignment: AlignmentType.LEFT,
  spacing: { line: 312, after: 60 },
  indent: { left: 360, hanging: 220 },
  children: [
    new TextRun({ text: '\u2022  ', size: 22, color: P.accent, bold: true }),
    ...(bold0 ? [new TextRun({ text: bold0, bold: true, size: 22, color: P.primary })] : []),
    new TextRun({ text, size: 22, color: P.body }),
  ],
})
const cellMargins = { top: 60, bottom: 60, left: 120, right: 120 }
const th = (text) => new TableCell({
  shading: { type: ShadingType.CLEAR, fill: P.primary },
  margins: cellMargins,
  children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text, bold: true, size: 20, color: 'FFFFFF' })] })],
})
const td = (text, opts = {}) => new TableCell({
  margins: cellMargins,
  shading: opts.fill ? { type: ShadingType.CLEAR, fill: opts.fill } : undefined,
  children: [new Paragraph({
    alignment: opts.align || AlignmentType.CENTER,
    children: [new TextRun({ text, size: 20, color: opts.color || P.body, bold: !!opts.bold })],
  })],
})
const tableTitle = (text) => new Paragraph({
  keepNext: true,
  spacing: { before: 160, after: 80 },
  children: [new TextRun({ text, bold: true, size: 20, color: P.secondary, italics: true })],
})
const mkTable = (rows) => new Table({
  width: { size: 100, type: WidthType.PERCENTAGE },
  layout: TableLayoutType.FIXED,
  borders: {
    top: { style: BorderStyle.SINGLE, size: 4, color: P.primary },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: P.primary },
    left: NB, right: NB,
    insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: 'C9D4E5' },
    insideVertical: { style: BorderStyle.SINGLE, size: 2, color: 'C9D4E5' },
  },
  rows: rows.map((r, i) => new TableRow({
    tableHeader: i === 0,
    cantSplit: true,
    // header row: strings -> th(); data rows: string | TableCell -> cell
    children: r.map((cell) => {
      if (i === 0) return typeof cell === 'string' ? th(cell) : cell
      return typeof cell === 'string' ? td(cell) : cell
    }),
  })),
})

// ---------- content ----------
const bodyChildren = []

bodyChildren.push(heading('1  Destinations Removed', HeadingLevel.HEADING_1))
bodyChildren.push(body('Two locations were removed from the active CAMPUSRIDE destination directory as instructed:'))
bodyChildren.push(bullet('Admus Concepts Hotel & Suites \u2014 retired from the destination register.', 'Admus Concepts Hotel & Suites \u2014 '))
bodyChildren.push(bullet('CarePlace \u2014 retired from the destination register.', 'CarePlace \u2014 '))
bodyChildren.push(body('Both locations are absent from the rider pickup and destination selectors, the interactive map location selection, destination search and autocomplete suggestions, and are refused server-side for any new ride booking (HTTP 400, "destination is not in the verified campus directory"). Their active fare assignments were removed with them. Any landmark row found under either name (or an alias) is retired \u2014 archived and inactive \u2014 and can never be re-created or re-activated, including by an administrator. No historical booking, payment or transaction record was deleted: rides and payments that reference either location keep their original location labels and fare snapshots for audit and reporting, and both records remain visible to administrators in the directory audit view.'))

bodyChildren.push(heading('2  Approved Destination Register Totals', HeadingLevel.HEADING_1))
bodyChildren.push(body('The university-approved destination register is now the single authoritative pricing source. Every active destination carries an approved shared-ride fare classification, and the register totals are exact:'))
bodyChildren.push(tableTitle('Table 1 \u2014 Active destination register'))
bodyChildren.push(mkTable([
  ['Classification', 'Shared individual fare', 'Destinations'],
  ['Standard', '\u20A6150 per passenger', '59'],
  ['Higher-fare', '\u20A6200 per passenger', '22'],
  ['Total active destinations', '\u2014', '81'],
]))
bodyChildren.push(body('The register was verified name-by-name against the approved list, including entries that are intentionally distinct (for example, SAPETRO Lecture Theatre and SAPETRO Lecture Theatre Entrance; Staff Quarters and Staff Quarters Entrance; Engineering Male Hostel and its Entrance; University Library and University Library Entrance; National Kitchen Cafeteria and National Kitchen Cafeteria 1; Tekena Tamuno Library as a higher-fare entry separate from the standard University Library). Both the local acceptance suite and the production smoke test assert 81 active destinations, exactly 59 standard and 22 higher-fare, on every run.'))

bodyChildren.push(heading('3  Fixed Individual Shared-Ride Fares \u2014 Confirmed', HeadingLevel.HEADING_1))
bodyChildren.push(body('Confirmed: the \u20A6150 and \u20A6200 prices are fixed individual passenger fares for shared rides, charged in full to every passenger. The backend is the single source of truth: the fare is computed server-side from the destination\u2019s approved classification at request time, at offer time, at acceptance time, and again when a driver approves a joining passenger. The fare is never divided among passengers, never treated as a minimum or starting price, and never negotiable \u2014 drivers cannot increase or decrease it and riders cannot set it from the browser. Each passenger has an individual booking (Passenger) record and an individual Payment record with its own gateway reference, linked to the same shared journey; each payment is independently verified before the seat is recorded as paid. A shared trip only departs once every seat has been individually paid.'))

bodyChildren.push(heading('4  Separate Charter Pricing \u2014 Confirmed', HeadingLevel.HEADING_1))
bodyChildren.push(body('Confirmed: charter bookings use the approved full-vehicle fare schedule, computed from the vehicle type and the destination classification. A charter passenger pays the whole-vehicle fare once; charter prices are never derived from the shared per-passenger fare and never multiplied by the number of passengers. Shared and charter remain separate booking types \u2014 a journey is exclusively one or the other (charter bookings cannot take extra passengers; a shared request cannot join an active charter), and drivers cannot modify charter fares.'))
bodyChildren.push(tableTitle('Table 2 \u2014 Approved charter fare schedule (whole vehicle)'))
bodyChildren.push(mkTable([
  ['Vehicle type', 'Max capacity', 'Standard destination', 'Higher-fare destination'],
  ['Keke', '3 passengers', '\u20A6450', '\u20A6600'],
  ['Car', '6 passengers', '\u20A6900', '\u20A61,200'],
  ['Shuttle bus', '8 passengers', '\u20A61,200', '\u20A61,800'],
]))
bodyChildren.push(body('Bikes are not in the approved charter schedule, so charter is unavailable for them (a bike seat is booked as a shared seat). The commission configuration was not changed: platform deductions continue to follow the existing fare-tier rules (shared per confirmed passenger, charter once per booking), and payment records keep platform commission, processing charges and driver payout strictly separated.'))

bodyChildren.push(heading('5  Database Components Updated', HeadingLevel.HEADING_1))
bodyChildren.push(bullet('the approved destination register: 59 standard + 22 higher-fare active entries, legacy entries and the two removed destinations archived (never deleted), id-stable upserts, and a hard block on re-adding or re-activating removed names.', 'Landmark directory (lib/rundrive/locations.ts + directory sync v3) \u2014 '))
bodyChildren.push(bullet('Landmark.active and Landmark.fareClass columns are part of the schema; the cloud start script applies them additively to any pre-existing database without touching accounts, rides or payments.', 'Landmark schema fields \u2014 '))
bodyChildren.push(bullet('fees.ts holds the fixed shared fares (\u20A6150/\u20A6200), the charter schedule (Keke/Car/Shuttle \u00D7 standard/higher) and the untouched commission tiers. All fare computation is server-side.', 'Fare engine (lib/rundrive/fees.ts) \u2014 '))
bodyChildren.push(bullet('ride creation validates pickup and destination against the active register, computes the register fare, rejects any browser-submitted fare that does not match, and stores a per-passenger fare snapshot; offers, direct acceptance and join approvals re-compute the register fare every time.', 'Rides API (/api/rides, /api/rides/offers) \u2014 '))
bodyChildren.push(bullet('payment initialisation is per seat at the snapshotted fare; settlement is atomic and idempotent \u2014 the same reference can never be settled twice; the Paystack webhook still verifies signature + gateway amount + metadata before recording success. Cash payments remain unavailable.', 'Payments (/api/payments/init, simulate, webhook + settle.ts) \u2014 '))
bodyChildren.push(bullet('administrator-only destination management (add, edit, fare classification, activate/deactivate, archive, merge, pickup/drop-off eligibility, GPS verification), fully audit-logged; riders and drivers receive 403.', 'Landmarks management API (/api/landmarks) \u2014 '))

bodyChildren.push(heading('6  Frontend Components Updated', HeadingLevel.HEADING_1))
bodyChildren.push(bullet('reads the single central directory for the pickup and destination selectors and shows the fixed per-passenger fare and the charter schedule per vehicle; the payment confirmation screen charges the register fare.', 'Rider booking dashboard \u2014 '))
bodyChildren.push(bullet('shared/charter toggle with the approved charter fare line per vehicle type; server-computed fares displayed, no client-side price input.', 'Shared and charter booking flows \u2014 '))
bodyChildren.push(bullet('both pickers, destination search, autocomplete and the interactive map consume the same central directory (active register entries only), so removed and inactive locations never appear.', 'Pickup/destination selectors, search, autocomplete and map \u2014 '))
bodyChildren.push(bullet('shows register fares for offers and join approvals; no fare-editing controls exist for drivers.', 'Driver dashboard \u2014 '))
bodyChildren.push(bullet('new "Campus directory & fare register" console: register statistics (81 active = 59 standard + 22 higher), per-destination shared and charter fare display, fare-classification editing (applies to new bookings only), activate/deactivate, archive, merge and coordinate verification.', 'Administrator destination management \u2014 '))
bodyChildren.push(bullet('ride history, driver transaction history and school transport monitoring/reports render the stored fare snapshots, so previously confirmed bookings never change when an administrator later reclassifies a destination.', 'History, transactions and monitoring \u2014 '))

bodyChildren.push(heading('7  Security and Payment Tests Completed', HeadingLevel.HEADING_1))
bodyChildren.push(body('Two test layers were run: an end-to-end acceptance suite against a scratch server seeded with the legacy directory (including both removed destinations and historical bookings that reference them), and a production smoke test against the live deployment.'))
bodyChildren.push(tableTitle('Table 3 \u2014 Acceptance test results'))
bodyChildren.push(mkTable([
  ['Area (spec \u00A79)', 'Checks', 'Result'],
  ['Destination directory (tests 1\u20135)', '12', 'All passed'],
  ['Shared pricing, fixed per passenger (tests 6\u201310)', '19', 'All passed'],
  ['Charter pricing, full-vehicle schedule (tests 11\u201315)', '19', 'All passed'],
  ['Security and payment (tests 16\u201320)', '16', 'All passed'],
  ['Administrator fare management (\u00A75)', '13', 'All passed'],
  ['Local acceptance suite total', '80 assertions (incl. driver-fare-tamper, price-manipulation and duplicate-reference rejections)', '80 / 80 passed'],
  ['Production smoke test (live site)', '24 checks: register counts, removed-destination refusal, \u20A6150/\u20A6200 shared fares end-to-end with payment, \u20A6450/\u20A6600 Keke charter, manipulated-fare rejection, duplicate reference rejection, management RBAC', '24 / 24 passed'],
]))
bodyChildren.push(body('Key verifications include: three passengers sharing one vehicle each hold the full \u20A6150 fare and produce three separate payment records (never one combined charge); the higher-fare destination charges every passenger \u20A6200; all six charter cells of the schedule match exactly; a driver submitting a \u20A65 or \u20A6100,000 price has no effect; browser-submitted fares that disagree with the register are rejected with HTTP 400; an already-settled payment reference is refused on every retry; and historical records referencing the removed destinations survive with their original labels, amounts, commissions and payouts.'))

bodyChildren.push(heading('8  Errors and Outstanding Issues', HeadingLevel.HEADING_1))
bodyChildren.push(bullet('a logic inversion in the driver offer route rejected every non-suspended driver\u2019s offer ("only approved drivers can make offers"). It was found by the acceptance suite, fixed, and all tests re-run green.', 'Fixed during this update \u2014 '))
bodyChildren.push(bullet('no functional issues remain. All 80 local acceptance assertions and all 24 production smoke checks pass on the live deployment.', 'Outstanding errors \u2014 '))
bodyChildren.push(bullet('(1) The live deployment runs without a Paystack secret key, so gateway payments operate in the clearly-scoped simulate mode; configuring PAYSTACK_SECRET_KEY switches the platform to real gateway checkout with signed-webhook verification (the code path is unchanged and already enforced). (2) Sandbox instance recycling resets the demo database to the deployment template \u2014 a property of the hosting environment, not of this change; the start script applies additive migrations so any pre-existing cloud database is upgraded in place without touching accounts, rides or payments. (3) Register entries without a surveyed position carry the documented campus-centroid placeholder with verified = false; coordinates are never invented, and 53 of 81 active destinations currently carry verified OpenStreetMap coordinates awaiting on-the-ground confirmation by an administrator.', 'Known environment limitations \u2014 '))

// ---------- document ----------
const doc = new Document({
  styles: { default: { document: {
    run: { font: { ascii: 'Calibri', eastAsia: 'Microsoft YaHei' }, size: 22, color: P.body },
    paragraph: { spacing: { line: 312 } },
  } } },
  sections: [
    {
      properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: buildCoverR1({
        title: 'Final Destination Directory, Fixed Shared Fares and Charter Pricing \u2014 Implementation Report',
        subtitle: 'CAMPUSRIDE (RunDrive) \u00B7 Redeemer\u2019s University, Ede',
        englishLabel: 'IMPLEMENTATION REPORT',
        metaLines: [
          'Platform: CAMPUSRIDE \u2014 https://rundrive-vx7h.zai-ai.site',
          'Scope: Destination register \u00B7 Fixed \u20A6150/\u20A6200 individual shared fares \u00B7 Charter schedule',
          'Verification: 80/80 acceptance assertions \u00B7 24/24 production checks',
          'Date: 11 December 2026',
        ],
        footerLeft: 'CAMPUSRIDE \u00B7 Owner & Developer',
        footerRight: 'Task 6 Implementation Report',
        palette: P,
      }),
    },
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: {
          size: { width: 11906, height: 16838 },
          margin: { top: 1440, bottom: 1440, left: 1701, right: 1417 },
          pageNumbers: { start: 1 },
        },
      },
      headers: {
        default: new Header({
          children: [new Paragraph({
            alignment: AlignmentType.RIGHT,
            border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: P.accent, space: 4 } },
            children: [new TextRun({ text: 'CAMPUSRIDE \u2014 Task 6 Implementation Report', size: 16, color: P.secondary })],
          })],
        }),
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: P.secondary })],
          })],
        }),
      },
      children: bodyChildren,
    },
  ],
})

Packer.toBuffer(doc).then((buf) => {
  fs.mkdirSync('/home/z/my-project/download', { recursive: true })
  fs.writeFileSync('/home/z/my-project/download/CAMPUSRIDE-Task6-Implementation-Report.docx', buf)
  console.log('report written')
})
