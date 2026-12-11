import { NextRequest, NextResponse } from 'next/server'
import { getSession } from '@/lib/rundrive/auth'
import {
  buildJourneyRecords,
  monitoringStats,
  filtersFromSearchParams,
  logAudit,
} from '@/lib/rundrive/records'
import { buildReportPdf, toCsv } from '@/lib/rundrive/pdf'

export const dynamic = 'force-dynamic'

type ReportType = 'daily' | 'weekly' | 'monthly' | 'department'

// GET /api/admin/reports — daily / weekly / monthly / department
// transportation reports (§7), exportable as CSV or PDF (§7.12).
//
// ADMIN ONLY. Reports always derive from the actual booking/payment
// records; a journey is "completed" only when the driver-completion
// transition recorded it (§8). Every generation and export is
// audit-logged.
export async function GET(req: NextRequest) {
  const session = await getSession()
  if (!session) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
  // School administrators AND the platform owner (highest privileges);
  // riders/drivers/unauthorised users are rejected.
  if (!session.user.isAdmin && !session.user.isOwner) {
    return NextResponse.json({ error: 'administrators only' }, { status: 403 })
  }
  try {
    const url = new URL(req.url)
    const type = (url.searchParams.get('type') || 'daily') as ReportType
    if (!['daily', 'weekly', 'monthly', 'department'].includes(type)) {
      return NextResponse.json({ error: 'unknown report type' }, { status: 400 })
    }
    const format = url.searchParams.get('format') || 'json'
    if (!['json', 'csv', 'pdf'].includes(format)) {
      return NextResponse.json({ error: 'unknown format' }, { status: 400 })
    }

    // ---- period resolution (UTC day/ISO-week/month boundaries) ----
    const now = new Date()
    const day = url.searchParams.get('date') // YYYY-MM-DD anchor
    const month = url.searchParams.get('month') // YYYY-MM
    const dept = (url.searchParams.get('dept') || '').trim().toUpperCase().slice(0, 3)
    let from: Date
    let to: Date
    let title: string
    if (type === 'daily') {
      const d = day ? new Date(`${day}T00:00:00.000Z`) : new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      )
      if (Number.isNaN(d.getTime())) {
        return NextResponse.json({ error: 'invalid date' }, { status: 400 })
      }
      from = d
      to = new Date(d.getTime() + 24 * 60 * 60 * 1000)
      title = `Daily Transportation Report — ${isoDay(from)}`
    } else if (type === 'weekly') {
      const d = day ? new Date(`${day}T00:00:00.000Z`) : new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
      )
      if (Number.isNaN(d.getTime())) {
        return NextResponse.json({ error: 'invalid date' }, { status: 400 })
      }
      const dow = (d.getUTCDay() + 6) % 7 // Monday = 0
      from = new Date(d.getTime() - dow * 24 * 60 * 60 * 1000)
      to = new Date(from.getTime() + 7 * 24 * 60 * 60 * 1000)
      title = `Weekly Transportation Report — week of ${isoDay(from)}`
    } else if (type === 'monthly') {
      const base = month || `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`
      const d = new Date(`${base}-01T00:00:00.000Z`)
      if (Number.isNaN(d.getTime())) {
        return NextResponse.json({ error: 'invalid month' }, { status: 400 })
      }
      from = d
      to = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1))
      title = `Monthly Transportation Report — ${base}`
    } else {
      if (!/^[A-Z]{3}$/.test(dept)) {
        return NextResponse.json({ error: 'Enter a 3-letter department code (e.g. ACC)' }, { status: 400 })
      }
      const range = filtersFromSearchParams(url.searchParams)
      from = range.from ?? new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
      to = range.to ?? new Date(now.getTime() + 24 * 60 * 60 * 1000)
      title = `Department Transportation Report — ${dept}`
    }

    // ---- records + summary from the real database ----
    const base = filtersFromSearchParams(url.searchParams)
    const records = await buildJourneyRecords({
      ...base,
      from,
      to,
      dept: type === 'department' ? dept : base.dept,
    })
    const stats = await monitoringStats(records)
    const completed = records.filter((r) => r.journeyStatus === 'done' && r.bookingStatus === 'confirmed')
    const summary = {
      period: { from: from.toISOString(), to: to.toISOString() },
      bookings: records.length,
      completedJourneys: stats.completedJourneys,
      studentsTransported: stats.studentsTransported,
      cancelledJourneys: stats.cancelledJourneys,
      sharedJourneys: stats.sharedJourneys,
      charterJourneys: stats.charterJourneys,
      grossFares: completed.reduce((t, r) => t + r.fare, 0),
    }

    const auditDetail = `${type} ${format} · ${records.length} record(s) · ${from.toISOString().slice(0, 10)} → ${to.toISOString().slice(0, 10)}`
    if (format === 'json') {
      await logAudit(session.user.id, 'report-generate', auditDetail)
      return NextResponse.json({ type, title, summary, stats, records })
    }

    // ---- CSV / PDF export (§7.12) ----
    await logAudit(session.user.id, 'report-export', auditDetail)
    const columns = [
      'Journey Ref', 'Booking Ref', 'Transaction Ref', 'Student', 'Matric No', 'Dept',
      'Driver', 'Driver ID', 'Vehicle', 'Vehicle Reg', 'Category', 'Pickup',
      'Destination', 'Departed', 'Completed', 'Fare (NGN)', 'Payment Status', 'Journey Status',
    ]
    const rows = records.map((r) => [
      r.journeyRef, r.bookingRef, r.transactionRef ?? '', r.studentName, r.studentMatric ?? '',
      r.department ?? '', r.driverName, r.driverId ?? '', r.vehicleType ?? '', r.vehicleReg ?? '',
      r.category, r.pickup, r.destination,
      r.departedAt ? isoDay(new Date(r.departedAt)) + ' ' + isoTime(new Date(r.departedAt)) : '',
      r.completedAt ? isoDay(new Date(r.completedAt)) + ' ' + isoTime(new Date(r.completedAt)) : '',
      String(r.fare), r.paymentStatus, r.journeyStatusLabel,
    ])
    const fileBase = `rundrive-${type}-report-${from.toISOString().slice(0, 10)}`
    const footer =
      'CAMPUSRIDE transportation accountability export — confidential; contains student personal data. ' +
      `Generated ${new Date().toISOString()} for ${session.user.name}.`

    if (format === 'csv') {
      return new NextResponse(toCsv(columns, rows), {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${fileBase}.csv"`,
        },
      })
    }

    const pdf = buildReportPdf({
      title,
      subtitle:
        `Period ${isoDay(from)} – ${isoDay(to)} · ${records.length} booking record(s) · ` +
        `${summary.completedJourneys} completed journey(s) · ${summary.studentsTransported} student(s) transported`,
      columns: [
        { label: 'Journey Ref', width: 50 }, { label: 'Booking Ref', width: 50 },
        { label: 'Transaction Ref', width: 66 }, { label: 'Student', width: 64 },
        { label: 'Matric No', width: 74 }, { label: 'Dept', width: 18 },
        { label: 'Driver', width: 56 }, { label: 'Vehicle', width: 26 },
        { label: 'Reg', width: 34 }, { label: 'Category', width: 30 },
        { label: 'Pickup', width: 46 }, { label: 'Destination', width: 50 },
        { label: 'Departed', width: 44 }, { label: 'Completed', width: 44 },
        { label: 'Fare', width: 30 }, { label: 'Payment', width: 34 },
        { label: 'Status', width: 32 },
      ],
      rows,
      footer,
    })
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${fileBase}.pdf"`,
      },
    })
  } catch {
    return NextResponse.json({ error: 'report failed' }, { status: 500 })
  }
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10)
const isoTime = (d: Date) => d.toISOString().slice(11, 16)
