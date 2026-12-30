// Owner & Developer Console — financial engine.
//
// SINGLE SOURCE OF TRUTH remains the existing Payment/Ride/Passenger
// records; this module NEVER rewrites them. On top of them it maintains:
//
//   LedgerEntry — append-only audit ledger: collections (payment verified),
//                  refunds, reversals, adjustments, settlements. Original
//                  transaction rows are never silently overwritten.
//   Settlement  — driver payout batches (pending → completed | cancelled).
//
// FINANCIAL SEMANTICS (§4):
//   collected funds        = Σ amount of successful payments
//   driver liabilities     = Σ driverPayout of successful payments
//                             + adjustments − reversals (driver view)
//   platform revenue       = Σ platformFee of successful payments
//   actual settlements     = Σ amount of COMPLETED settlements only
// A driver balance is never described as paid out until the settlement is
// CONFIRMED (status = completed).
//
// Ledger entries of type 'collection' / 'refund' / 'settlement' /
// 'settlement-cancel' are narrative audit records — their financial effect
// is already reflected in the Payment/ Settlement rows they describe, so
// the computations below only apply 'adjustment' and 'reversal' entries.
import { db } from '@/lib/db'
import type { Payment, Ride } from '@prisma/client'
import { splitPaymentIds } from '@/lib/rundrive/subaccounts'

// ---- append-only ledger writer ----

export type LedgerType =
  | 'collection'
  | 'refund'
  | 'reversal'
  | 'adjustment'
  | 'settlement'
  | 'settlement-cancel'
  | 'payout' // automatic Flutterwave transfer to a driver's bank account

export async function appendLedger(entry: {
  type: LedgerType
  paymentId?: string | null
  paymentRef?: string | null
  driverId?: string | null
  amount: number
  reason?: string
  actorId: string
}): Promise<void> {
  try {
    await db.ledgerEntry.create({
      data: {
        type: entry.type,
        paymentId: entry.paymentId ?? null,
        paymentRef: entry.paymentRef ?? null,
        driverId: entry.driverId ?? null,
        amount: Math.round(entry.amount),
        reason: (entry.reason ?? '').slice(0, 300),
        actorId: entry.actorId,
      },
    })
  } catch {
    /* the ledger must never break the payment flow itself */
  }
}

// ---- transaction-level financial view (§2) ----

export type FinanceRow = {
  paymentId: string
  reference: string
  riderId: string
  riderName: string
  riderMatric: string | null
  driverId: string | null
  driverName: string
  rideId: string
  bookingRef: string | null
  vehicleType: string | null
  vehicleReg: string | null
  tripType: string
  grossFare: number
  platformFee: number
  processingFee: number
  netDriver: number
  paymentStatus: string
  gatewayStatus: string | null
  settlementStatus: 'settled' | 'settlement-pending' | 'unsettled'
  settlementRef: string | null
  createdAt: number
}

export async function buildFinanceRows(filter?: {
  driverId?: string | null
  status?: string | null
  tripType?: string | null
  search?: string | null
}): Promise<FinanceRow[]> {
  const payments = await db.payment.findMany({ orderBy: { createdAt: 'desc' }, take: 2000 })
  const rideIds = [...new Set(payments.map((p) => p.rideId))]
  const rides = rideIds.length ? await db.ride.findMany({ where: { id: { in: rideIds } } }) : []
  const rideById = new Map<string, Ride>(rides.map((r) => [r.id, r]))

  const driverIds = [...new Set(rides.map((r) => r.driverId).filter(Boolean))] as string[]
  const drivers = driverIds.length
    ? await db.driver.findMany({ where: { id: { in: driverIds } } })
    : []
  const driverById = new Map(drivers.map((d) => [d.id, d]))
  const userIds = [
    ...new Set([...payments.map((p) => p.userId), ...driverIds]),
  ]
  const users = userIds.length
    ? await db.user.findMany({ where: { id: { in: userIds } } })
    : []
  const userById = new Map(users.map((u) => [u.id, u]))

  // Settlement map: payment id → its non-cancelled settlement.
  const settlements = await db.settlement.findMany({
    where: { status: { not: 'cancelled' } },
  })
  const settledPayment = new Map<string, { id: string; status: string }>()
  for (const s of settlements) {
    for (const pid of s.paymentIds.split(',').filter(Boolean)) {
      settledPayment.set(pid, { id: s.id, status: s.status })
    }
  }

  const rows: FinanceRow[] = []
  for (const p of payments) {
    const ride = rideById.get(p.rideId)
    const driver = ride?.driverId ? driverById.get(ride.driverId) : undefined
    const rider = userById.get(p.userId)
    const driverUser = ride?.driverId ? userById.get(ride.driverId) : undefined
    const s = p.passengerId ? settledPayment.get(p.id) : undefined
    const row: FinanceRow = {
      paymentId: p.id,
      reference: p.reference,
      riderId: p.userId,
      riderName: rider?.name ?? 'Unknown',
      riderMatric: rider?.matricNo ?? null,
      driverId: ride?.driverId ?? null,
      driverName: ride?.driverId ? driverUser?.name ?? 'Driver' : 'Unassigned',
      rideId: p.rideId,
      bookingRef: p.passengerId ?? null,
      vehicleType: driver?.vehicle ?? null,
      vehicleReg: driver?.plate ?? null,
      tripType: ride?.tripType ?? 'shared',
      grossFare: p.amount,
      platformFee: p.platformFee,
      processingFee: p.processingFee,
      netDriver: p.driverPayout,
      paymentStatus: p.status,
      gatewayStatus: p.gatewayStatus ?? null,
      settlementStatus:
        p.status !== 'success'
          ? 'unsettled'
          : s?.status === 'completed'
            ? 'settled'
            : s?.status === 'pending'
              ? 'settlement-pending'
              : 'unsettled',
      settlementRef: s?.id ?? null,
      createdAt: p.createdAt.getTime(),
    }
    // ---- filters ----
    if (filter?.driverId && row.driverId !== filter.driverId) continue
    if (filter?.status && row.paymentStatus !== filter.status) continue
    if (filter?.tripType && row.tripType !== filter.tripType) continue
    if (filter?.search) {
      const q = filter.search.toLowerCase()
      const hay = `${row.reference} ${row.riderName} ${row.riderMatric ?? ''} ${row.driverName} ${row.vehicleReg ?? ''}`.toLowerCase()
      if (!hay.includes(q)) continue
    }
    rows.push(row)
  }
  return rows
}

// ---- platform-wide financial summary (§2 dashboard) ----

export type PlatformFinancials = {
  totalPassengerPayments: number // collected funds (successful payments)
  grossRevenue: number // gross transportation fares collected
  totalPlatformDeductions: number
  totalProcessingFees: number
  driverEarnings: number // driver liabilities from delivered payments
  pendingSettlements: number // Σ pending settlement amounts
  completedSettlements: number // Σ confirmed settlement amounts
  pendingSettlementCount: number
  completedSettlementCount: number
  failedTransactions: number
  failedTransactionsTotal: number
  refundsTotal: number // Σ refunded payment amounts
  refundCount: number
  reversalTotal: number // Σ recorded reversals (driver-liability view)
  adjustmentsTotal: number // Σ signed adjustments
  transactionCount: number
  successCount: number
  platformRevenue: number // deductions net of nothing — the platform's cut
}

export async function platformFinancials(): Promise<PlatformFinancials> {
  const [payments, settlements, ledger] = await Promise.all([
    db.payment.findMany(),
    db.settlement.findMany(),
    db.ledgerEntry.findMany({ where: { type: { in: ['adjustment', 'reversal'] } } }),
  ])
  const success = payments.filter((p) => p.status === 'success')
  const failed = payments.filter((p) => p.status === 'failed')
  const refunded = payments.filter((p) => p.status === 'refunded')
  const completed = settlements.filter((s) => s.status === 'completed')
  const pending = settlements.filter((s) => s.status === 'pending')
  const sum = (arr: { amount: number }[]) => arr.reduce((t, x) => t + x.amount, 0)
  return {
    totalPassengerPayments: sum(success),
    grossRevenue: sum(success),
    totalPlatformDeductions: success.reduce((t, p) => t + p.platformFee, 0),
    totalProcessingFees: success.reduce((t, p) => t + p.processingFee, 0),
    driverEarnings: success.reduce((t, p) => t + p.driverPayout, 0),
    pendingSettlements: sum(pending),
    completedSettlements: sum(completed),
    pendingSettlementCount: pending.length,
    completedSettlementCount: completed.length,
    failedTransactions: failed.length,
    failedTransactionsTotal: sum(failed),
    refundsTotal: sum(refunded),
    refundCount: refunded.length,
    reversalTotal: ledger.filter((l) => l.type === 'reversal').reduce((t, l) => t + l.amount, 0),
    adjustmentsTotal: ledger
      .filter((l) => l.type === 'adjustment')
      .reduce((t, l) => t + l.amount, 0),
    transactionCount: payments.length,
    successCount: success.length,
    platformRevenue: success.reduce((t, p) => t + p.platformFee, 0),
  }
}

// ---- individual driver financial account (§3) ----

export type DriverAccount = {
  driverId: string
  totalEarnings: number // everything earned (pending + available + settled)
  pendingBalance: number // payouts on journeys not yet completed
  availableBalance: number // payable now minus settlements already made
  settledEarnings: number // CONFIRMED settlements only
  adjustmentsTotal: number
  grossCollected: number
  directSettled: number // split-paid: settled straight to the driver's bank by Flutterwave
  transactions: FinanceRow[]
  ledger: {
    id: string
    type: string
    amount: number
    reason: string
    paymentRef: string | null
    actorId: string
    createdAt: number
  }[]
}

export async function driverAccount(driverId: string): Promise<DriverAccount | null> {
  const driver = await db.driver.findUnique({ where: { id: driverId } })
  if (!driver) return null
  const rides = await db.ride.findMany({ where: { driverId }, select: { id: true, status: true } })
  const statusByRide = new Map(rides.map((r) => [r.id, r.status]))
  const payments = await db.payment.findMany({
    where: { rideId: { in: rides.map((r) => r.id) } },
    orderBy: { createdAt: 'desc' },
  })
  const success = payments.filter((p) => p.status === 'success')
  // Which of these were split-paid directly to the driver's bank (subaccount
  // splits) — excluded from every "we owe the driver" bucket below.
  const split = await splitPaymentIds(success.map((p) => p.id))
  // Narrative ledger + financial adjustments/reversals for THIS driver.
  const ledgerRows = await db.ledgerEntry.findMany({
    where: { driverId },
    orderBy: { createdAt: 'desc' },
    take: 200,
  })
  // Adjustments are flat signed amounts (always hit the delivered/available
  // bucket). Reversals are applied against the SAME bucket their payment
  // sits in — reversing a delivered journey's payment reduces the available
  // balance, reversing an undelivered one reduces the pending balance.
  const adjustmentsTotal = ledgerRows
    .filter((l) => l.type === 'adjustment')
    .reduce((t, l) => t + l.amount, 0)
  const reversalRows = ledgerRows.filter((l) => l.type === 'reversal')
  const revPaymentIds = reversalRows.map((l) => l.paymentId).filter(Boolean) as string[]
  const revPayments = revPaymentIds.length
    ? await db.payment.findMany({ where: { id: { in: revPaymentIds } } })
    : []
  const revPaymentById = new Map(revPayments.map((p) => [p.id, p]))
  let reversalDelivered = 0
  let reversalPending = 0
  for (const l of reversalRows) {
    const p = l.paymentId ? revPaymentById.get(l.paymentId) : null
    if (!p || statusByRide.get(p.rideId) === 'done') reversalDelivered += l.amount
    else reversalPending += l.amount
  }

  const settlements = await db.settlement.findMany({
    where: { driverId, status: { in: ['pending', 'completed'] } },
  })
  const settledEarnings = settlements
    .filter((s) => s.status === 'completed')
    .reduce((t, s) => t + s.amount, 0)
  const pendingSettled = settlements
    .filter((s) => s.status === 'pending')
    .reduce((t, s) => t + s.amount, 0)

  const payoutDelivered =
    success
      .filter((p) => statusByRide.get(p.rideId) === 'done' && !split.has(p.id))
      .reduce((t, p) => t + p.driverPayout, 0) + reversalDelivered
  const payoutPending =
    success
      .filter((p) => statusByRide.get(p.rideId) !== 'done' && !split.has(p.id))
      .reduce((t, p) => t + p.driverPayout, 0) + reversalPending
  // Split-paid rides: the driver's share was sent DIRECTLY to their bank by
  // Flutterwave at payment time. Shown for transparency, but excluded from
  // the balances above — the platform never held this money, so it is not
  // available to settle through the Owner Console.
  const directSettled =
    success.filter((p) => split.has(p.id)).reduce((t, p) => t + p.driverPayout, 0)

  const earnedDelivered = payoutDelivered + adjustmentsTotal
  const available = earnedDelivered - settledEarnings - pendingSettled
  const totalEarnings = payoutDelivered + payoutPending + adjustmentsTotal

  // Transaction-level history for this driver (reuse the shared builder).
  const transactions = (await buildFinanceRows({ driverId })).filter(
    (r) => statusByRide.has(r.rideId)
  )

  return {
    driverId,
    totalEarnings,
    pendingBalance: payoutPending,
    availableBalance: available,
    settledEarnings,
    adjustmentsTotal,
    grossCollected: success.reduce((t, p) => t + p.amount, 0),
    directSettled,
    transactions,
    ledger: ledgerRows.map((l) => ({
      id: l.id,
      type: l.type,
      amount: l.amount,
      reason: l.reason,
      paymentRef: l.paymentRef,
      actorId: l.actorId,
      createdAt: l.createdAt.getTime(),
    })),
  }
}

// ---- settlements (§4/§5 nav) ----

// Successful payments on COMPLETED journeys that are not already attached
// to a pending/completed settlement — the only funds a settlement may cover.
export async function eligibleSettlementPayments(driverId: string): Promise<Payment[]> {
  const rides = await db.ride.findMany({
    where: { driverId, status: 'done' },
    select: { id: true },
  })
  if (!rides.length) return []
  const payments = await db.payment.findMany({
    where: { rideId: { in: rides.map((r) => r.id) }, status: 'success' },
  })
  const taken = new Set(
    (
      await db.settlement.findMany({ where: { status: { not: 'cancelled' } } })
    ).flatMap((s) => s.paymentIds.split(',').filter(Boolean))
  )
  // Split-paid payments never enter a settlement batch: their driver share
  // was settled DIRECTLY to the driver's bank by Flutterwave at payment
  // time (subaccount split), so there is nothing for the platform to pay
  // out — attaching them here would double-pay the driver.
  const split = await splitPaymentIds(payments.map((p) => p.id))
  return payments.filter((p) => !taken.has(p.id) && !split.has(p.id))
}

export type SettlementResult = { ok: boolean; error?: string; settlementId?: string }

export async function createSettlement(
  actorId: string,
  driverId: string,
  note: string,
  paymentIds?: string[]
): Promise<SettlementResult> {
  const driver = await db.driver.findUnique({ where: { id: driverId } })
  if (!driver) return { ok: false, error: 'driver not found' }
  const eligible = await eligibleSettlementPayments(driverId)
  const eligibleIds = new Set(eligible.map((p) => p.id))
  const chosen = paymentIds?.length ? paymentIds.filter((id) => eligibleIds.has(id)) : eligible.map((p) => p.id)
  if (!chosen.length) return { ok: false, error: 'no eligible completed-journey payments to settle' }
  const amount = eligible.filter((p) => chosen.includes(p.id)).reduce((t, p) => t + p.driverPayout, 0)
  if (amount <= 0) return { ok: false, error: 'settlement amount must be positive' }
  const settlement = await db.settlement.create({
    data: {
      driverId,
      amount,
      status: 'pending',
      paymentIds: [...new Set(chosen)].sort().join(','),
      note: note.slice(0, 300),
      createdById: actorId,
    },
  })
  return { ok: true, settlementId: settlement.id }
}

export async function confirmSettlement(
  actorId: string,
  settlementId: string
): Promise<SettlementResult> {
  const s = await db.settlement.findUnique({ where: { id: settlementId } })
  if (!s) return { ok: false, error: 'settlement not found' }
  if (s.status !== 'pending') return { ok: false, error: `settlement already ${s.status}` }
  await db.settlement.update({
    where: { id: settlementId },
    data: { status: 'completed', completedAt: new Date(), completedById: actorId },
  })
  await appendLedger({
    type: 'settlement',
    driverId: s.driverId,
    amount: -s.amount,
    reason: `Settlement ${s.id.slice(-8)} confirmed (${s.paymentIds.split(',').length} payment(s))`,
    actorId,
  })
  return { ok: true, settlementId }
}

export async function cancelSettlement(
  actorId: string,
  settlementId: string,
  reason: string
): Promise<SettlementResult> {
  const s = await db.settlement.findUnique({ where: { id: settlementId } })
  if (!s) return { ok: false, error: 'settlement not found' }
  if (s.status !== 'pending') return { ok: false, error: `only pending settlements can be cancelled (this one is ${s.status})` }
  await db.settlement.update({
    where: { id: settlementId },
    data: { status: 'cancelled', cancelledAt: new Date(), cancelledById: actorId },
  })
  await appendLedger({
    type: 'settlement-cancel',
    driverId: s.driverId,
    amount: 0,
    reason: `Settlement ${s.id.slice(-8)} cancelled before confirmation${reason ? ': ' + reason : ''}`,
    actorId,
  })
  return { ok: true, settlementId }
}
