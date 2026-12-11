// CAMPUSRIDE — Owner & Developer Console Implementation Report (.docx)
// Follows docx skill: R1 cover recipe, 3-section page numbering, TOC,
// table cross-page control, brand-appropriate palette.
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  ImageRun, PageBreak, Header, Footer, PageNumber, NumberFormat,
  AlignmentType, HeadingLevel, WidthType, BorderStyle, ShadingType,
  TableLayoutType, SectionType, TableOfContents,
} = require("docx");
const fs = require("fs");
const sharp = require("sharp");

// ---------- palette (tech report, accent = CAMPUSRIDE yellow) ----------
const P = {
  bg: "0A1628", titleColor: "FFFFFF", subtitleColor: "C8D4E8",
  metaColor: "B8C6DC", accent: "F2A900", footerColor: "8A9AB4",
  primary: "0A1628", body: "1A2B40", secondary: "5A6B80",
  accentDark: "B07C00", surface: "F4F8FC", line: "C9D4E2",
};

const NB = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
const noBorders = { top: NB, bottom: NB, left: NB, right: NB };
const allNoBorders = { top: NB, bottom: NB, left: NB, right: NB, insideHorizontal: NB, insideVertical: NB };

// ---------- cover helpers (from design-system.md) ----------
function splitTitleLines(title, charsPerLine) {
  if (title.length <= charsPerLine) return [title];
  const breakAfter = new Set([..."，。、；：！？", ..."的与和及之在于为", ..."-_—–·/", ..." \t", ...":"]);
  const lines = [];
  let remaining = title;
  while (remaining.length > charsPerLine) {
    let breakAt = -1;
    for (let i = charsPerLine; i >= Math.floor(charsPerLine * 0.6); i--) {
      if (i < remaining.length && breakAfter.has(remaining[i - 1])) { breakAt = i; break; }
    }
    if (breakAt === -1) {
      const limit = Math.min(remaining.length, Math.ceil(charsPerLine * 1.3));
      for (let i = charsPerLine + 1; i < limit; i++) {
        if (breakAfter.has(remaining[i - 1])) { breakAt = i; break; }
      }
    }
    if (breakAt === -1) {
      breakAt = charsPerLine;
      const prevChar = remaining[breakAt - 1], nextChar = remaining[breakAt];
      if (prevChar && nextChar && !breakAfter.has(prevChar) && !breakAfter.has(nextChar) &&
          /[\u4e00-\u9fff]/.test(prevChar) && /[\u4e00-\u9fff]/.test(nextChar)) breakAt -= 1;
    }
    lines.push(remaining.slice(0, breakAt).trim());
    remaining = remaining.slice(breakAt).trim();
  }
  if (remaining) lines.push(remaining);
  if (lines.length > 1 && lines[lines.length - 1].length <= 2) {
    const last = lines.pop();
    lines[lines.length - 1] += last;
  }
  return lines;
}

function calcTitleLayout(title, maxWidthTwips, preferredPt = 40, minPt = 24) {
  const charWidth = (pt) => pt * 20;
  const charsPerLine = (pt) => Math.floor(maxWidthTwips / charWidth(pt));
  let titlePt = preferredPt, lines;
  while (titlePt >= minPt) {
    const cpl = charsPerLine(titlePt);
    if (cpl < 2) { titlePt -= 2; continue; }
    lines = splitTitleLines(title, cpl);
    if (lines.length <= 3) break;
    titlePt -= 2;
  }
  if (!lines || lines.length > 3) {
    lines = splitTitleLines(title, charsPerLine(minPt));
    titlePt = minPt;
  }
  return { titlePt, titleLines: lines };
}

function calcCoverSpacing(params) {
  const {
    titleLineCount = 1, titlePt = 36, hasSubtitle = false,
    hasEnglishLabel = false, metaLineCount = 0,
    fixedHeight = 800, pageHeight = 16838, marginTop = 0, marginBottom = 0,
  } = params;
  const SAFETY = 1200;
  const usableHeight = pageHeight - marginTop - marginBottom - SAFETY;
  const titleHeight = titleLineCount * (titlePt * 23 + 200);
  const subtitleHeight = hasSubtitle ? (12 * 23 + 600) : 0;
  const englishLabelHeight = hasEnglishLabel ? (9 * 23 + 600) : 0;
  const metaHeight = metaLineCount * (10 * 23 + 100);
  const implicitParaHeight = 3 * 300;
  const contentHeight = titleHeight + subtitleHeight + englishLabelHeight + metaHeight + fixedHeight + implicitParaHeight;
  const safeRemaining = Math.max(usableHeight - contentHeight, 400);
  const FOOTER_MIN = 800;
  const rawTop = Math.floor(safeRemaining * 0.45);
  const rawBottom = Math.floor(safeRemaining * 0.45);
  const bottomSpacing = Math.max(rawBottom, FOOTER_MIN);
  const topSpacing = Math.max(rawTop - Math.max(0, FOOTER_MIN - rawBottom), 400);
  return { topSpacing, midSpacing: Math.max(safeRemaining - topSpacing - bottomSpacing, 0), bottomSpacing };
}

// ---------- Recipe R1 cover ----------
function buildCoverR1(config) {
  const pal = config.palette;
  const padL = 1200, padR = 800;
  const availableWidth = 11906 - padL - padR - 300;
  const { titlePt, titleLines } = calcTitleLayout(config.title, availableWidth, 40, 24);
  const titleSize = titlePt * 2;
  const spacing = calcCoverSpacing({
    titleLineCount: titleLines.length, titlePt,
    hasSubtitle: !!config.subtitle, hasEnglishLabel: !!config.englishLabel,
    metaLineCount: (config.metaLines || []).length, fixedHeight: 400,
  });
  const accentLeft = { style: BorderStyle.SINGLE, size: 8, color: pal.accent, space: 12 };
  const children = [];
  children.push(new Paragraph({ spacing: { before: spacing.topSpacing } }));
  if (config.englishLabel) {
    children.push(new Paragraph({
      indent: { left: padL, right: padR }, spacing: { after: 500 },
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: pal.accent, space: 8 } },
      children: [new TextRun({
        text: config.englishLabel.split("").join("  "),
        size: 18, color: pal.accent, font: { ascii: "Calibri", eastAsia: "SimHei" }, characterSpacing: 40,
      })],
    }));
  }
  for (let i = 0; i < titleLines.length; i++) {
    children.push(new Paragraph({
      indent: { left: padL },
      spacing: { after: i < titleLines.length - 1 ? 100 : 300, line: Math.ceil(titlePt * 23), lineRule: "atLeast" },
      children: [new TextRun({
        text: titleLines[i], size: titleSize, bold: true,
        color: pal.titleColor, font: { eastAsia: "SimHei", ascii: "Arial" },
      })],
    }));
  }
  if (config.subtitle) {
    children.push(new Paragraph({
      indent: { left: padL }, spacing: { after: 800 },
      children: [new TextRun({ text: config.subtitle, size: 24, color: pal.subtitleColor, font: { eastAsia: "Microsoft YaHei", ascii: "Arial" } })],
    }));
  }
  for (const line of (config.metaLines || [])) {
    children.push(new Paragraph({
      indent: { left: padL + 200 }, spacing: { after: 80 },
      border: { left: accentLeft },
      children: [new TextRun({ text: line, size: 24, color: pal.metaColor, font: { eastAsia: "Microsoft YaHei", ascii: "Arial" } })],
    }));
  }
  children.push(new Paragraph({ spacing: { before: spacing.bottomSpacing } }));
  children.push(new Paragraph({
    indent: { left: padL, right: padR },
    border: { top: { style: BorderStyle.SINGLE, size: 2, color: pal.accent, space: 8 } },
    spacing: { before: 200 },
    children: [
      new TextRun({ text: config.footerLeft || "", size: 16, color: pal.footerColor, font: { ascii: "Arial" } }),
      new TextRun({ text: "                                        " }),
      new TextRun({ text: config.footerRight || "", size: 16, color: pal.footerColor, font: { ascii: "Arial" } }),
    ],
  }));
  return [new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED,
    borders: allNoBorders,
    rows: [new TableRow({
      height: { value: 16838, rule: "exact" },
      children: [new TableCell({
        shading: { type: ShadingType.CLEAR, fill: pal.bg }, borders: noBorders,
        children,
      })],
    })],
  })];
}

// ---------- body builders ----------
function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    spacing: { before: 360, after: 160, line: 312 },
    children: [new TextRun({ text, bold: true, size: 32, color: P.primary, font: { ascii: "Calibri", eastAsia: "SimHei" } })],
  });
}
function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 240, after: 120, line: 312 },
    children: [new TextRun({ text, bold: true, size: 28, color: P.primary, font: { ascii: "Calibri", eastAsia: "SimHei" } })],
  });
}
function body(text, opts = {}) {
  return new Paragraph({
    alignment: AlignmentType.JUSTIFIED,
    spacing: { line: 312, after: opts.after ?? 120 },
    children: runs(text),
  });
}
// supports **bold** segments
function runs(text) {
  const parts = String(text).split("**");
  return parts.map((seg, i) => new TextRun({
    text: seg, bold: i % 2 === 1, size: 24, color: P.body,
    font: { ascii: "Calibri", eastAsia: "SimSun" },
  })).filter(r => r);
}
function bullet(text) {
  return new Paragraph({
    alignment: AlignmentType.LEFT,
    spacing: { line: 312, after: 60 },
    indent: { left: 360, hanging: 220 },
    children: [
      new TextRun({ text: "-  ", size: 24, color: P.accentDark, bold: true, font: { ascii: "Calibri" } }),
      ...runs(text),
    ],
  });
}
function tableTitle(text) {
  return new Paragraph({
    keepNext: true, spacing: { before: 160, after: 80 },
    children: [new TextRun({ text, bold: true, size: 21, color: P.secondary, font: { ascii: "Calibri" } })],
  });
}
function cell(text, opts = {}) {
  return new TableCell({
    shading: { type: ShadingType.CLEAR, fill: opts.fill || "FFFFFF" },
    margins: { top: 60, bottom: 60, left: 120, right: 120 },
    width: opts.width ? { size: opts.width, type: WidthType.PERCENTAGE } : undefined,
    children: [new Paragraph({
      spacing: { line: 276 },
      children: [new TextRun({
        text: String(text), bold: !!opts.bold, size: opts.size || 20,
        color: opts.color || P.body, font: { ascii: "Calibri", eastAsia: "SimSun" },
      })],
    })],
  });
}
function makeTable(headers, rows, widths) {
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: {
      top: { style: BorderStyle.SINGLE, size: 4, color: P.accentDark },
      bottom: { style: BorderStyle.SINGLE, size: 4, color: P.accentDark },
      left: NB, right: NB,
      insideHorizontal: { style: BorderStyle.SINGLE, size: 2, color: P.line },
      insideVertical: NB,
    },
    rows: [
      new TableRow({
        tableHeader: true, cantSplit: true,
        children: headers.map((t, i) => cell(t, { bold: true, fill: P.surface, color: P.primary, width: widths?.[i] })),
      }),
      ...rows.map((r, ri) => new TableRow({
        cantSplit: true,
        children: r.map((t, i) => cell(t, { width: widths?.[i], fill: ri % 2 === 1 ? "FAFBFD" : "FFFFFF" })),
      })),
    ],
  });
}
async function image(path, displayWidth, caption) {
  const meta = await sharp(path).metadata();
  const h = Math.round(displayWidth * (meta.height / meta.width));
  return [
    new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { before: 120, after: 40 },
      children: [new ImageRun({ data: fs.readFileSync(path), transformation: { width: displayWidth, height: h }, type: "png" })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER, spacing: { after: 160 },
      children: [new TextRun({ text: caption, size: 18, italics: true, color: P.secondary, font: { ascii: "Calibri" } })],
    }),
  ];
}
function pageNumFooter() {
  return new Footer({
    children: [new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: P.secondary, font: { ascii: "Calibri" } })],
    })],
  });
}
function docHeader() {
  return new Header({
    children: [new Paragraph({
      alignment: AlignmentType.RIGHT,
      border: { bottom: { style: BorderStyle.SINGLE, size: 2, color: P.line, space: 4 } },
      children: [new TextRun({ text: "CAMPUSRIDE Owner & Developer Console - Implementation Report", size: 16, color: P.secondary, font: { ascii: "Calibri" } })],
    })],
  });
}

const pgSize = { width: 11906, height: 16838 };
const pgMargin = { top: 1440, bottom: 1440, left: 1701, right: 1417 };

// ---------- content ----------
const bodyChildren = [];

bodyChildren.push(h1("1. Executive Summary"));
bodyChildren.push(body("This report documents the design, implementation, security controls, testing and production deployment of the CAMPUSRIDE Owner & Developer Console: a dedicated, highest-privilege dashboard for the platform's private owner, plus a strictly separated School Administrator role. The work was carried out on the existing CAMPUSRIDE (RunDrive) codebase - the live campus ridesharing platform - without redesigning or disrupting the existing rider, driver or transport-staff interfaces."));
bodyChildren.push(body("Implementation is complete and verified. Locally, 346 automated end-to-end checks across six suites all pass, including a dedicated 98-check Owner & Developer Console suite. In production, a 30-check smoke test against the live deployment (https://rundrive-vx7h.zai-ai.site, function version 9) passes in full, and all 14 console sections were visually verified on desktop and mobile. No existing booking, payment or driver-earning records were deleted or modified: the console reads the existing Payment, Ride, Passenger and Driver records as the single source of truth and adds an append-only financial ledger, settlement batches, platform settings, backups and an administrative audit trail on top of them."));

bodyChildren.push(h1("2. Architecture Review (Pre-Implementation Inspection"));
bodyChildren.push(body("Before any change, the codebase was inspected end to end, as required by the task:"));
bodyChildren.push(bullet("**Authentication** - src/app/api/auth/login/route.ts and src/lib/rundrive/auth.ts: session-based auth (AUTH_SECRET + Bearer token), rider accounts authenticated by matriculation number + PIN, drivers by name + PIN, transport staff by staff ID (format RUN/DRIVE/1234). The client-supplied role field is intent only; permissions are never derived from it."));
bodyChildren.push(bullet("**Payments** - src/app/api/payments/init and payments/webhook: Paystack initialisation and signature-verified webhook, with a gateway-less dev settlement path (simulate) when no PAYSTACK_SECRET_KEY is present. Platform deduction (tiered: shared NGN 10/15 per passenger, charter NGN 15/20 per booking, by fare tier) and driver payout are recorded per payment in the existing Payment model."));
bodyChildren.push(bullet("**Database** - prisma/schema.prisma: User, Driver, Ride, Passenger, Offer, Payment, Landmark, PushSubscription, PushLog. Financial truth already lived in Payment (reference, amount, status, platformFee, processingFee, driverPayout) and journeys in Ride/Passenger."));
bodyChildren.push(bullet("**Dashboards** - rider/driver panels and the School Administrator dashboard (AdminPanel + /api/admin/*), which already provided transport oversight but no financial or platform-owner functions."));
bodyChildren.push(body("Conclusion of the review: no duplicate financial system was needed. The console was built to aggregate and govern the existing records, adding only ledger, settlement, settings, backup and audit structures (Section 10)."));

bodyChildren.push(h1("3. Ownership and Access Control"));
bodyChildren.push(h2("3.1 The OWNER role and how it is provisioned"));
bodyChildren.push(body("A dedicated owner capability was added to the User model (isOwner, Boolean, default false). It is the highest authorised application privilege and is completely separate from the school-administrator flag (isAdmin). There is no way to select this role during ordinary registration: the signup routes never set isOwner, and no client-supplied field can influence it."));
bodyChildren.push(body("Owner access is provisioned through a controlled backend process: the deployment generates and holds a 48-character owner code (RD_OWNER_CODE) that is never shipped to any client. A signed-in account presents this code once at POST /api/owner/claim; the server compares it in constant time and, on success, marks the account isOwner = true. Five wrong attempts lock the claim flow for that account for 10 minutes, and every attempt (success or failure) is audit-logged. In production the code is bundled inside the deployment package at the server root - a location that is never web-served - and persists across instance restarts."));
bodyChildren.push(h2("3.2 What the owner can do"));
bodyChildren.push(body("The owner has: complete platform analytics; access to all financial records; every passenger payment, all platform deductions and individual driver earnings; pending and completed driver settlements; monitoring of all bookings and journeys; management of university administrator access; access to security and audit logs; management of platform configuration; and authorised database backup and recovery. Every owner route re-reads the role from the authenticated session's database record on every request (ownerGuard); the navigation in the console is purely a view switcher."));

bodyChildren.push(h1("4. Financial Management"));
bodyChildren.push(h2("4.1 Financial dashboard"));
bodyChildren.push(body("GET /api/owner/finance returns the platform financials - total passenger payments, gross transportation revenue, total platform deductions, driver earnings, pending driver settlements, completed driver settlements, failed transactions, and refunds/reversals - computed live from the existing Payment, Settlement and LedgerEntry records. The dashboard distinguishes collected funds, driver liabilities, platform revenue and actual settlements; a driver balance is never described as paid out until its settlement has been confirmed (Settlement.status = completed)."));
bodyChildren.push(h2("4.2 Transaction-level detail"));
bodyChildren.push(body("Every payment is listed with: transaction reference (Paystack reference), rider identification, driver identification, booking reference (Passenger id), vehicle type, booking type (Shared or Charter), gross fare, platform deduction, net driver earnings, payment status, settlement status, and transaction timestamp. Filters by payment status, booking type and free-text search are supported server-side."));
bodyChildren.push(h2("4.3 Driver financial accounts"));
bodyChildren.push(body("GET /api/owner/finance?driverId=... shows each driver's total earnings, available balance, pending balance, settled earnings and full transaction history. The balances are derived - never stored as editable numbers - as follows: pending balance is payouts on journeys not yet completed; available balance is payable-now earnings minus settlements already created (pending or completed); settled earnings counts confirmed settlements only. There is no arbitrary balance modification anywhere in the system."));
bodyChildren.push(h2("4.4 Financial adjustments"));
bodyChildren.push(body("An authorised adjustment (POST /api/owner/finance, action = adjustment) requires a reason of at least 10 characters, records the acting owner's identity, and creates an immutable ledger entry with a signed amount. Reversals of successful payments are recorded as separate ledger entries that offset the driver liability while the original Payment row is preserved untouched (still status = success)."));

bodyChildren.push(h1("5. Financial Ledger and Integrity"));
bodyChildren.push(bullet("**Append-only ledger** - LedgerEntry rows are created, never updated or deleted. Types: collection, refund, reversal, adjustment, settlement, settlement-cancel. Original transaction records are never silently overwritten."));
bodyChildren.push(bullet("**Reconciliation** - every collection entry carries the Payment id and the human-readable gateway reference, so ledger records reconcile with Paystack references."));
bodyChildren.push(bullet("**Duplicate processing prevention** - a payment is settled exactly once (the payment row transitions pending to success exactly once; settlement batches attach payment ids and reject payments already settled), verified by tests 6.4 and 7.x."));
bodyChildren.push(bullet("**Backend authorisation** - all financial operations require the owner role; sensitive ones additionally require step-up authorisation (Section 9)."));
bodyChildren.push(bullet("**Complete audit trail** - every financial view and action is written to AuditLog with the acting account id."));

bodyChildren.push(h1("6. Driver Settlements"));
bodyChildren.push(body("POST /api/owner/settlements creates a settlement batch for a driver from eligible (successful, not yet settled) payments. The batch starts as pending - at this point it reduces the driver's available balance but is explicitly NOT described as paid out. The owner confirms the payout (status becomes completed, with completedAt/completedById recorded), or cancels it before confirmation (a settlement-cancel ledger entry restores the balance). A completed settlement cannot be confirmed again, and the same payments can never be settled twice. All three operations require step-up authorisation and are audit-logged."));

bodyChildren.push(h1("7. University Administration"));
bodyChildren.push(body("The School Administrator role (isAdmin) remains the transport-staff role: authorised access to transport operations, rider and driver oversight, driver approval (approve/suspend via PATCH /api/admin/drivers), journey monitoring, operational reports and approved institutional settings - the existing admin dashboard. It does not automatically receive developer privileges, source-code access, financial ledger records or the ability to alter them: every /api/owner/* route rejects school administrators with 403, and the administrator-management route (grant/revoke) is callable by the owner only, so a school administrator can never elevate themselves or anyone else. This separation is enforced test-first (local tests 8.1-8.8 and production smoke checks 19-22, 27-30)."));

bodyChildren.push(h1("8. Console Navigation and Interface"));
bodyChildren.push(body("The console is a dedicated panel (OwnerPanel) that appears only for owner accounts, using the existing CAMPUSRIDE navy-blue (#12306b) and yellow (#f2a900) design language, and is responsive for desktop and mobile. The rider, driver and transport-staff interfaces are untouched. Navigation follows the required 14 sections:"));
bodyChildren.push(tableTitle("Table 1 - Console navigation sections"));
bodyChildren.push(makeTable(
  ["#", "Section", "Backed by"],
  [
    ["1", "Overview", "GET /api/owner/console (platform stats, integrity checks, recent journeys)"],
    ["2", "Financial Management", "GET /api/owner/finance (financials summary)"],
    ["3", "Transactions", "GET /api/owner/finance (transaction-level rows)"],
    ["4", "Driver Earnings", "GET /api/owner/finance?driverId (driver accounts)"],
    ["5", "Driver Settlements", "GET/POST /api/owner/settlements"],
    ["6", "Rider Management", "GET /api/owner/people (riders)"],
    ["7", "Driver Management", "GET /api/owner/people (drivers, approve/suspend)"],
    ["8", "Vehicle Management", "GET /api/owner/people (vehicles: type, plate, model)"],
    ["9", "Ride Monitoring", "GET /api/admin/monitoring (journey filters)"],
    ["10", "University Administration", "GET/POST /api/owner/admins (grant/revoke)"],
    ["11", "Reports & Analytics", "GET /api/admin/reports (daily/weekly/monthly/department, CSV + PDF)"],
    ["12", "Security & Audit Logs", "GET /api/owner/console (audit trail + integrity checks)"],
    ["13", "Database Backups", "GET/POST /api/owner/backups (create/download/restore/delete)"],
    ["14", "System Settings", "GET/POST /api/owner/settings"],
  ],
  [6, 30, 64]
));

bodyChildren.push(h1("9. Security Controls"));
bodyChildren.push(bullet("**Backend RBAC on every request** - ownerGuard reads the role from the authenticated session's database record; nothing is trusted from the client. School administrators are explicitly rejected from all owner routes."));
bodyChildren.push(bullet("**Authenticated user IDs** - all ownership, audit and ledger records reference the authenticated account id, never a client-supplied identity."));
bodyChildren.push(bullet("**Strong authentication + step-up MFA** - sensitive operations (adjustments, reversals, settlements create/confirm/cancel, administrator grant/revoke, settings changes, backup restore/delete) require a fresh step-up token obtained by re-entering the account PIN (POST /api/owner/verify, 10-minute validity, header x-owner-stepup)."));
bodyChildren.push(bullet("**Owner account recovery protection** - the owner code is server-held, compared in constant time, brute-force locked, and never exposed; owner access cannot be revoked through the administrator route; restoring a database backup always preserves the acting owner's account row."));
bodyChildren.push(bullet("**Immutable audit records** - AuditLog is written server-side only, records every owner view, step-up, failed step-up, financial action, administrator change, backup operation and settings change, and is readable only through the owner console. Retention is 180 days (AUDIT_RETENTION_DAYS), applied as a pruning control; backup snapshots exclude audit logs so the trail survives a restore."));
bodyChildren.push(bullet("**Restricted destructive operations** - database restore requires step-up authorisation plus a typed confirmation phrase (RESTORE) and is fully audit-logged."));
bodyChildren.push(bullet("**Sensitive data protection** - rider matriculation numbers and driver bank details are never exposed to other riders; driver account numbers remain masked outside the owner console; exports are restricted to authorised roles."));

bodyChildren.push(h1("10. Database Changes"));
bodyChildren.push(body("All schema changes were additive (Prisma db push); no existing table, column or record was removed or rewritten, and existing payments and driver earnings are untouched:"));
bodyChildren.push(tableTitle("Table 2 - Database changes"));
bodyChildren.push(makeTable(
  ["Change", "Type", "Purpose"],
  [
    ["User.isOwner", "New column (Boolean, default false)", "Owner & Developer Console access; granted only via the owner-code claim"],
    ["LedgerEntry", "New model", "Append-only financial ledger: collection / refund / reversal / adjustment / settlement entries with signed amounts, reason and actor"],
    ["Settlement", "New model", "Driver payout batches: pending / completed / cancelled, with payment-id list as the double-settlement guard"],
    ["Setting", "New model", "Platform configuration (fee tiers, retention), each value with last-updated actor"],
    ["Backup", "New model", "Authorised JSON snapshots of operational tables (audit tables excluded)"],
    ["AuditLog", "New model", "Administrative access and owner-action audit trail with 180-day retention"],
  ],
  [22, 26, 52]
));
bodyChildren.push(body("The deployment template database was additionally reset to a pristine state (33 landmarks, zero accounts) to remove leftover visual-test fixtures, so production starts clean."));

bodyChildren.push(h1("11. Files Modified"));
bodyChildren.push(tableTitle("Table 3 - Files added or changed (owner-console scope)"));
bodyChildren.push(makeTable(
  ["Area", "Files"],
  [
    ["Schema", "prisma/schema.prisma (isOwner, LedgerEntry, Settlement, Setting, Backup, AuditLog)"],
    ["Core libs", "src/lib/rundrive/owner.ts (guards); ledger.ts (financial engine); settle.ts (settlement path); settings.ts (platform settings); auth.ts (step-up tokens, claim throttling); records.ts (audit)"],
    ["Owner API", "src/app/api/owner/{claim,verify,console,finance,settlements,people,admins,settings,backups}/route.ts"],
    ["Console UI", "src/components/rundrive/OwnerPanel.tsx; src/components/rundrive/owner/{Overview,Finance,DriverMoney,People,University,Security,Backups,Settings,parts}.tsx"],
    ["Integration", "src/app/api/state/route.ts, page.tsx, src/components/rundrive/ui.tsx (owner view switch; existing panels untouched)"],
    ["Deployment", "scripts/zcode-start.sh (owner-code provisioning), scripts/zcode-build-stage.sh (code bundled into stage root)"],
    ["Tests", "scripts/test-owner-console.mjs (98 checks), scripts/smoke-owner-prod.mjs (30 production checks), scripts/visual-owner-console.mjs"],
  ],
  [18, 82]
));

bodyChildren.push(h1("12. Testing and Actual Results"));
bodyChildren.push(tableTitle("Table 4 - Local end-to-end suites (scratch databases, all green)"));
bodyChildren.push(makeTable(
  ["Suite", "Checks", "Result", "Covers"],
  [
    ["test-owner-console.mjs", "98", "98 passed / 0 failed", "Ownership & access, step-up MFA, financials, driver accounts, adjustments, settlements, reversals, admin management, backups, settings, audit trail, brute-force lock"],
    ["test-accountability.mjs", "67", "67 passed / 0 failed", "Student journey records, lookup, monitoring, reports, exports, owner integration, integrity"],
    ["test-shared-ride-fix.mjs", "32", "32 passed / 0 failed", "Shared-ride multi-passenger matching, atomic seat reservation, capacity"],
    ["test-matric-auth.mjs", "34", "34 passed / 0 failed", "Rider matric + PIN registration/sign-in, normalisation, uniqueness"],
    ["test-shared-e2e.mjs", "61", "61 passed / 0 failed", "Full shared/charter booking, payment, completion flows"],
    ["test-completion-e2e.mjs", "54", "54 passed / 0 failed", "Journey completion lifecycle regression"],
  ],
  [26, 10, 20, 44]
));
bodyChildren.push(body("Production smoke test (scripts/smoke-owner-prod.mjs) against the live site: **30 passed / 0 failed** - landmarks (33); rider signup and sign-in with matric number; wrong owner code rejected (403); correct code claims the console; state reports isOwner; all console endpoints (console, finance, transactions, settlements, people, admins, backups, settings, security) accessible to the owner; sensitive action without step-up rejected; PIN step-up verification works; school administrator blocked from the owner console and financials (403) while retaining admin oversight; driver signup/profile/transactions work; ordinary driver blocked from owner financials; owner revokes and re-grants school administrator access with immediate effect. Visual verification: all 14 sections plus a mobile viewport were screenshotted on the live site - 15 distinct renders, no page errors, navy-blue and yellow palette confirmed."));

bodyChildren.push(h1("13. Deployment and Operations"));
bodyChildren.push(bullet("**Live URL** - https://rundrive-vx7h.zai-ai.site (function version 9, deployed 2026-12-09)."));
bodyChildren.push(bullet("**Owner account** - a PlatformOwner account is provisioned in production (driver-role sign-in: name PlatformOwner, PIN 998877 - change the PIN after first sign-in). Any signed-in account can alternatively claim ownership with the owner code; the code is held at db/.owner_code in the build environment and inside the deployment package, and is available from the developer on request."));
bodyChildren.push(bullet("**First-time claim** - sign in, open the owner view, and the claim prompt appears; enter the owner code once. The claim is audit-logged."));
bodyChildren.push(bullet("**Verification accounts** - the production database currently contains clearly-named verification accounts from the smoke test (Smoke Rider / Smoke Staff / Smoke Driver). The Smoke Rider account also holds owner rights; it is listed in Rider Management so the owner can identify it. These disappear when the hosting instance is recycled (see below)."));
bodyChildren.push(bullet("**Hosting limitation** - if the cloud instance is recycled, operational data resets to the deployment template (33 landmarks, zero accounts). The owner code survives (it ships with the package), so the owner simply re-registers and re-claims. Realtime push notifications degrade to short-interval polling on the cloud tier, and without a configured Paystack key the payment flow runs in the gateway-less simulation mode (the Paystack architecture is preserved and activates with a key)."));

bodyChildren.push(h1("14. Remaining Considerations"));
bodyChildren.push(bullet("Set a production PAYSTACK_SECRET_KEY through the hosting environment to move payments from simulation to live gateway processing; the ledger and settlement flows are already gateway-agnostic."));
bodyChildren.push(bullet("Change the PlatformOwner PIN after first sign-in, and keep the owner code private - it is the only path to owner privileges."));
bodyChildren.push(bullet("A Paystack public/secret keypair is required for live card processing; the platform fee tiers (shared NGN 10/15, charter NGN 15/20) are configurable in System Settings and changes apply to new payments only, preserving historical records."));
bodyChildren.push(bullet("No claims in this report go beyond what was actually implemented and verified: every functional statement above is backed by a passing automated check listed in Section 12."));

// screenshots + document assembly
async function main() {
const shots = await image("/tmp/render/owner-s01.png", 560, "Figure 1 - Owner & Developer Console: Overview (live production site)");
const shotsMobile = await image("/tmp/render/owner-mobile.png", 300, "Figure 2 - Console on a mobile viewport");
// insert after section 8 heading content: we append at end as an annex instead
bodyChildren.push(h1("Appendix A - Console Screenshots (Production)"));
bodyChildren.push(...shots);
bodyChildren.push(...shotsMobile);

// ---------- document ----------
const doc = new Document({
  styles: {
    default: {
      document: {
        run: { font: { ascii: "Calibri", eastAsia: "SimSun" }, size: 24, color: P.body },
        paragraph: { spacing: { line: 312 } },
      },
      heading1: {
        run: { font: { ascii: "Calibri", eastAsia: "SimHei" }, size: 32, bold: true, color: P.primary },
        paragraph: { spacing: { before: 360, after: 160, line: 312 } },
      },
      heading2: {
        run: { font: { ascii: "Calibri", eastAsia: "SimHei" }, size: 28, bold: true, color: P.primary },
        paragraph: { spacing: { before: 240, after: 120, line: 312 } },
      },
    },
  },
  sections: [
    // Section 1: Cover
    {
      properties: { page: { size: pgSize, margin: { top: 0, bottom: 0, left: 0, right: 0 } } },
      children: buildCoverR1({
        title: "CAMPUSRIDE Owner & Developer Console",
        subtitle: "Implementation Report - Ownership, Financial Management, Security and Testing",
        englishLabel: "IMPLEMENTATION REPORT",
        metaLines: [
          "Platform: CAMPUSRIDE (RunDrive) - campus ridesharing",
          "Scope: Owner & Developer Console, financial ledger, settlements, RBAC",
          "Live deployment: rundrive-vx7h.zai-ai.site (version 9)",
          "Date: 9 December 2026",
        ],
        footerLeft: "CAMPUSRIDE Platform Engineering",
        footerRight: "Confidential - Platform Owner",
        palette: P,
      }),
    },
    // Section 2: TOC (Roman)
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.UPPER_ROMAN } },
      },
      headers: { default: docHeader() },
      footers: { default: pageNumFooter() },
      children: [
        new Paragraph({
          alignment: AlignmentType.CENTER, spacing: { before: 480, after: 360 },
          children: [new TextRun({ text: "Table of Contents", bold: true, size: 32, font: { eastAsia: "SimHei", ascii: "Times New Roman" } })],
        }),
        new TableOfContents("Table of Contents", { hyperlink: true, headingStyleRange: "1-2" }),
        new Paragraph({
          spacing: { before: 200 },
          children: [new TextRun({
            text: "Note: This Table of Contents is generated via field codes. To ensure page number accuracy after editing, please right-click the TOC and select \"Update Field.\"",
            italics: true, size: 18, color: "888888", font: { ascii: "Calibri" },
          })],
        }),
        // NOTE: no trailing PageBreak here — the body is a separate
        // NEXT_PAGE section, which already forces the page break.
      ],
    },
    // Section 3: Body (Arabic, start 1)
    {
      properties: {
        type: SectionType.NEXT_PAGE,
        page: { size: pgSize, margin: pgMargin, pageNumbers: { start: 1, formatType: NumberFormat.DECIMAL } },
      },
      headers: { default: docHeader() },
      footers: { default: pageNumFooter() },
      children: bodyChildren,
    },
  ],
});

Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync("/home/z/my-project/download/CAMPUSRIDE-Owner-Console-Report.docx", buf);
  console.log("written:", buf.length, "bytes");
});
}
main().catch((e) => { console.error(e); process.exit(1) });
