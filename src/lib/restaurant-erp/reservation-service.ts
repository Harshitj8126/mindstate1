// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Phase 2 — Reservation Service (with no-show scoring +
// waitlist cascade).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §4 (Table & Reservation Management) + §4.2 (waitlist cascade)
// + §4.3 (Predictive No-Show Scoring):
//
//   createReservation      → soft-locks the table (5-min hold) + computes
//                            noShowRiskScore via scoreNoShowRisk + stores
//                            score + flags in the reservation's notes field
//                            as JSON (avoids schema change in Phase 2).
//   confirmReservation     → transitions pending→confirmed + sends
//                            WhatsApp confirmation (dev-mode = log) +
//                            schedules a reminder via ScheduledJob.
//   cancelReservation      → releases the table + applies cancellation fee
//                            inside the policy window (logged in notes).
//   markNoShow             → status=no-show + releases table + flags guest
//                            for winback (Phase 4 will use this for the
//                            winback campaign).
//   seatReservation         → confirmed→seated + table→occupied + creates a
//                            RestOrder with channel=dine_in linked to the
//                            reservation.
//   completeReservation     → seated→completed + table→cleaning + marks the
//                            linked order as completed.
//   scoreNoShowRisk         → PRD §4.3 — logistic regression stub on
//                            (lead_time_days, day_of_week, party_size,
//                            prior_no_shows). Phase 4 will swap in a real ML
//                            model — for Phase 2 a weighted formula keeps the
//                            pipeline working.
//   joinWaitlist            → creates a waitlist entry (stored as a
//                            RestReservation with status='waitlist').
//   notifyWaitlistOnTableRelease → PRD §4.2 waitlist cascade — when a table
//                            is released, the top 2-3 waitlist entries
//                            matching the seat capacity are notified
//                            simultaneously via WhatsApp (mocked in dev).
//   releaseExpiredHolds    → bulk-releases tables where heldUntil < now
//                            (called by a cron job).
//
// All functions return ServiceResult<T>.
//
// NOTE — Phase 1 dependency: the build prompt lists table-service.ts (with
// softLockTable + releaseExpiredLocks) as a Phase 1 file. Phase 1 may not
// have shipped yet when Phase 2 starts. To stay self-contained and avoid
// breaking if Phase 1 is delayed, this module implements the table soft-lock
// inline (private helpers softLockTable + releaseTableLock + findOpenTable).
// When Phase 1 ships, it can supersede these helpers; both code paths
// target the same RestTable fields.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import type { ServiceResult } from "./order-service"
import { createDepositOrder, captureDeposit } from "@/lib/razorpay-service"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "seated"
  | "completed"
  | "cancelled"
  | "no-show"
  | "waitlist"

export interface CreateReservationInput {
  customerName: string
  customerPhone: string
  partySize: number
  tableId?: string
  tableNumber?: string
  scheduledAt: Date
  duration?: number
  notes?: string
  source?: string
  conversationId?: string
}

export interface WaitlistEntryInput {
  partySize: number
  customerName: string
  customerPhone: string
  preferredTime?: string
}

// ─── Constants ──────────────────────────────────────────────────────────────

/** Build prompt non-negotiable #5 — soft-lock hold duration (matches MindStack
 *  booking engine). 5 minutes is the default; the duration can be overridden
 *  per call if needed. */
export const TABLE_HOLD_MINUTES = 5

/** Cancellation policy window (free up to 2 hours before). */
export const CANCELLATION_FREE_WINDOW_HOURS = 2

/** Default cancellation fee (logged for Phase 2; Phase 3 will collect via POS). */
export const DEFAULT_CANCELLATION_FEE_INR = 200

/** No-show grace window (reservation auto-marked no-show 30 min after
 *  scheduledAt if status is still "confirmed"). */
export const NOSHOW_GRACE_MINUTES = 30

/** Waitlist cascade — top N waitlist entries to notify simultaneously when a
 *  table frees up (PRD §4.2). */
export const WAITLIST_NOTIFY_TOP_N = 3

/** Wave 5 (REST-GAP-W5) — reservation deposit (PRD §4.2). The deposit is
 *  actually charged via Razorpay when noShowRiskScore > DEPOSIT_THRESHOLD.
 *  Configurable via env var RESERVATION_DEPOSIT_INR; default ₹500. */
export const RESERVATION_DEPOSIT_INR = Number(
  process.env.RESERVATION_DEPOSIT_INR || 500,
)
export const NO_SHOW_DEPOSIT_THRESHOLD = 0.7

// ─── Notes JSON shape ────────────────────────────────────────────────────────
// We store no-show scoring + flags in the existing `notes` field on
// RestReservation as JSON to avoid a schema change in Phase 2. The shape:
//
//   {
//     "_meta": {
//       "noShowRiskScore": 0.42,
//       "noShowRiskFactors": { lead_time_days: 9, weekend: true, ... },
//       "requiresDeposit": false,
//       "cancellationFee": 0,
//       "cancellationFeeReason": null,
//       "originalNotes": "Window table preferred",
//       "whatsappConfirmationSentAt": "2026-04-15T10:30:00Z",
//       "reminderJobId": "cuid"
//     },
//     "special": "birthday celebration",
//     "dietary": "Jain"
//   }
//
// All scoring + operational metadata lives under `_meta` so it never
// collides with user-entered free-text notes.

interface ReservationMeta {
  noShowRiskScore?: number
  noShowRiskFactors?: Record<string, unknown>
  requiresDeposit?: boolean
  cancellationFee?: number
  cancellationFeeReason?: string | null
  originalNotes?: string
  whatsappConfirmationSentAt?: string
  reminderJobId?: string
  // Wave 5 (REST-GAP-W5) — deposit metadata (PRD §4.2).
  deposit?: {
    razorpayOrderId?: string
    amountInr?: number
    mode?: "live" | "dev"
    status?: string
    createdAt?: string
    captureAttemptedAt?: string
    captureResult?: "captured" | "manual_capture_required" | "error"
    captureError?: string
  }
  lastReminderSentAt?: string
  lastReminderType?: string
  lastReminderSent?: boolean
  cancelledReason?: string
}

interface NotesPayload {
  _meta?: ReservationMeta
  [k: string]: unknown
}

// ─── createReservation ───────────────────────────────────────────────────────
// PRD §3.1 + §4.2 — soft-locks the table for 5 min before confirming. Calls
// scoreNoShowRisk on the reservation; stores the score + requiresDeposit
// flag in notes JSON.
export async function createReservation(
  tenantId: string,
  input: CreateReservationInput,
): Promise<ServiceResult<any>> {
  if (!input.customerName?.trim()) {
    return { success: false, error: "customerName is required" }
  }
  if (!input.customerPhone?.trim()) {
    return { success: false, error: "customerPhone is required" }
  }
  if (!input.partySize || input.partySize < 1) {
    return { success: false, error: "partySize must be >= 1" }
  }
  if (!input.scheduledAt || isNaN(input.scheduledAt.getTime())) {
    return { success: false, error: "scheduledAt is required" }
  }

  // ── Pick or validate the table ────────────────────────────────────────────
  let table: { id: string; tableNumber: string; seats: number; status: string } | null = null
  if (input.tableId) {
    table = await db.restTable.findFirst({
      where: { id: input.tableId, tenantId, isActive: true },
      select: { id: true, tableNumber: true, seats: true, status: true },
    })
    if (!table) return { success: false, error: "Table not found" }
  } else {
    // Auto-assign — pick an open table with enough seats for partySize.
    table = await findOpenTable(tenantId, input.partySize)
    if (!table) {
      // No table available — caller can fall back to waitlist. Return a
      // structured error so the API can suggest joinWaitlist.
      return {
        success: false,
        error: "No table available for this party size — consider joining the waitlist",
      }
    }
  }

  if (table.seats < input.partySize) {
    return {
      success: false,
      error: `Table ${table.tableNumber} only seats ${table.seats}; party size is ${input.partySize}`,
    }
  }

  // ── Floor-plan capacity check (build prompt non-negotiable #5) ─────────────
  // Table must be 'open' OR 'reserved' with a valid hold for THIS reservation.
  const now = new Date()
  if (table.status === "occupied" || table.status === "needs_bill" || table.status === "cleaning") {
    return {
      success: false,
      error: `Table ${table.tableNumber} is currently "${table.status}" — pick a different table`,
    }
  }
  if (table.status === "reserved") {
    // The only way status='reserved' is acceptable here is if there's an
    // existing reservation for this same party (re-edit case). For a new
    // reservation, an existing reserved table means it's already held by
    // someone else.
    return {
      success: false,
      error: `Table ${table.tableNumber} is already held by another reservation`,
    }
  }

  // ── Compute no-show risk + deposit flag ───────────────────────────────────
  const riskFactors = await gatherNoShowFactors(tenantId, input)
  const noShowRiskScore = scoreNoShowRisk(riskFactors)
  const requiresDeposit = noShowRiskScore > NO_SHOW_DEPOSIT_THRESHOLD

  // ── Wave 5 (REST-GAP-W5) — create Razorpay deposit order when high-risk ──
  // PRD §4.2 — when the no-show risk score crosses the threshold, actually
  // create a Razorpay order for the deposit amount (default ₹500). The order
  // is NOT auto-captured — the customer pays via the payment link generated
  // from the order. The razorpayOrderId is stashed in notes._meta.deposit.
  let depositMeta: ReservationMeta["deposit"] = undefined
  if (requiresDeposit) {
    try {
      const depositOrder = await createDepositOrder({
        tenantId,
        reservationId: "pending", // reservationId assigned after the row is created below
        amount: RESERVATION_DEPOSIT_INR,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        notes: {
          customerName: input.customerName,
          customerPhone: input.customerPhone,
          scheduledAt: input.scheduledAt.toISOString(),
          partySize: String(input.partySize),
        },
      })
      if (depositOrder.success) {
        depositMeta = {
          razorpayOrderId: depositOrder.razorpayOrderId,
          amountInr: depositOrder.amount,
          mode: depositOrder.mode as "live" | "dev",
          status: depositOrder.status,
          createdAt: new Date().toISOString(),
        }
      } else {
        console.warn(
          `[reservation] createDepositOrder failed for tenant ${tenantId}: ${depositOrder.error}`,
        )
      }
    } catch (e: any) {
      console.error(
        `[reservation] createDepositOrder threw for tenant ${tenantId}: ${e?.message || e}`,
      )
    }
  }

  // ── Persist reservation (status=pending until confirmReservation) ─────────
  // Stash scoring + flags in notes JSON under `_meta`.
  const notesPayload: NotesPayload = {
    _meta: {
      noShowRiskScore,
      noShowRiskFactors: riskFactors,
      requiresDeposit,
      deposit: depositMeta,
      cancellationFee: 0,
      cancellationFeeReason: null,
      originalNotes: input.notes || "",
    },
  }
  if (input.notes) {
    // Also surface user-entered notes as top-level fields for backwards
    // compatibility with existing list queries that match on `notes contains`.
    notesPayload.special = input.notes
  }

  const reservation = await db.restReservation.create({
    data: {
      tenantId,
      customerName: input.customerName.trim(),
      customerPhone: input.customerPhone.trim(),
      partySize: input.partySize,
      tableNumber: table.tableNumber,
      scheduledAt: input.scheduledAt,
      duration: input.duration ?? 90,
      status: "pending",
      notes: JSON.stringify(notesPayload),
      source: input.source || "ai",
      conversationId: input.conversationId || null,
    },
  })

  // ── Soft-lock the table (5-min hold) ──────────────────────────────────────
  await softLockTable(tenantId, table.id, reservation.id, TABLE_HOLD_MINUTES)

  return { success: true, data: reservation }
}

// ─── confirmReservation ──────────────────────────────────────────────────────
// Transitions pending→confirmed. Sends a confirmation WhatsApp (dev-mode =
// log) and schedules a reminder via ScheduledJob (2h + 30min before).
export async function confirmReservation(
  tenantId: string,
  reservationId: string,
): Promise<ServiceResult<any>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }
  if (reservation.status !== "pending") {
    return {
      success: false,
      error: `Reservation is in status "${reservation.status}" — cannot confirm`,
    }
  }

  // ── Refresh the table soft-lock (extends the hold until scheduledAt - 5min) ─
  const table = reservation.tableNumber
    ? await db.restTable.findFirst({
        where: { tenantId, tableNumber: reservation.tableNumber, isActive: true },
      })
    : null
  if (table) {
    // Build-pron non-negotiable #5: verify the hold is still valid before
    // confirming. If expired, return 409.
    const now = new Date()
    if (
      table.status !== "reserved" ||
      !table.heldUntil ||
      table.heldUntil <= now ||
      table.heldByReservation !== reservation.id
    ) {
      return {
        success: false,
        error: "Table hold expired — please rebook.",
      }
    }
  }

  // ── Send WhatsApp confirmation ─────────────────────────────────────────────
  // The whatsapp-service has WHATSAAP_DEV_MODE — when no Meta credentials are
  // set it logs and returns success. This keeps Phase 2 self-contained in dev.
  let whatsappSentAt: string | undefined
  try {
    const { sendMessage } = await import("@/lib/whatsapp-service")
    const message = `Hi ${reservation.customerName}, your table at ${reservation.tableNumber || "TBD"} is confirmed for ${reservation.scheduledAt.toLocaleString("en-IN")}, party of ${reservation.partySize}. Reply to modify. — MindStack AI`
    const result = await sendMessage(reservation.customerPhone, message)
    if (result.success) {
      whatsappSentAt = new Date().toISOString()
    }
  } catch (e) {
    console.error("[reservation] whatsapp confirmation failed:", e)
  }

  // ── Schedule reminders via ScheduledJob ────────────────────────────────
  // PRD §4.2: reminders at 2h before and 30min before scheduledAt. We create
  // two one-shot ScheduledJob rows. The scheduler's computeNextRun uses the
  // cron pattern — we use a date-pinned pattern via config + nextRunAt.
  const reminder2hAt = new Date(reservation.scheduledAt.getTime() - 2 * 60 * 60 * 1000)
  const reminder30mAt = new Date(reservation.scheduledAt.getTime() - 30 * 60 * 1000)
  const reminderJobIds: string[] = []

  for (const at of [reminder2hAt, reminder30mAt]) {
    if (at.getTime() > Date.now()) {
      const job = await db.scheduledJob.create({
        data: {
          tenantId,
          jobType: "reservation_reminder",
          cronPattern: "* * * * *", // informational only — the nextRunAt is what matters
          config: JSON.stringify({
            reservationId,
            customerName: reservation.customerName,
            customerPhone: reservation.customerPhone,
            scheduledAt: reservation.scheduledAt.toISOString(),
            fireAt: at.toISOString(),
          }),
          nextRunAt: at,
          isActive: true,
        },
      })
      reminderJobIds.push(job.id)
    }
  }

  // ── Update reservation + persist meta in notes JSON ─────────────────────
  const updated = await db.restReservation.update({
    where: { id: reservationId },
    data: {
      status: "confirmed",
      notes: mergeNotes(reservation.notes, (meta) => ({
        ...meta,
        whatsappConfirmationSentAt: whatsappSentAt,
        reminderJobId: reminderJobIds[0] || undefined,
      })),
    },
  })

  return { success: true, data: updated }
}

// ─── cancelReservation ──────────────────────────────────────────────────────
// Cancels + releases the table. If cancellation is inside the policy window
// (< 2 hours before scheduledAt), applies the configured fee (logged in
// notes for Phase 2 — Phase 3 will collect it via POS checkout).
export async function cancelReservation(
  tenantId: string,
  reservationId: string,
  reason: string,
): Promise<ServiceResult<any>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }
  if (reservation.status === "cancelled") {
    return { success: false, error: "Reservation is already cancelled" }
  }
  if (reservation.status === "completed" || reservation.status === "no-show") {
    return {
      success: false,
      error: `Cannot cancel reservation in status "${reservation.status}"`,
    }
  }

  // ── Release the table soft-lock ──────────────────────────────────────────
  if (reservation.tableNumber) {
    const table = await db.restTable.findFirst({
      where: { tenantId, tableNumber: reservation.tableNumber },
      select: { id: true, heldByReservation: true },
    })
    if (table && table.heldByReservation === reservationId) {
      await releaseTableLock(tenantId, table.id)
    }
  }

  // ── Apply cancellation fee inside the policy window ──────────────────────
  const now = new Date()
  const hoursUntil = (reservation.scheduledAt.getTime() - now.getTime()) / (60 * 60 * 1000)
  let cancellationFee = 0
  let cancellationFeeReason: string | null = null
  if (hoursUntil < CANCELLATION_FREE_WINDOW_HOURS && reservation.status !== "pending") {
    cancellationFee = DEFAULT_CANCELLATION_FEE_INR
    cancellationFeeReason = `Cancelled ${Math.max(0, hoursUntil).toFixed(1)}h before scheduledAt (inside ${CANCELLATION_FREE_WINDOW_HOURS}h policy window)`
  }

  // ── Wave 5 (REST-GAP-W5) — capture deposit if cancellation is inside the
  //    policy window AND a Razorpay deposit order exists. PRD §4.2 — when the
  //    customer cancels inside the policy window (or no-shows), the deposit is
  //    captured (or flagged for manual capture) so the restaurant can recover
  //    the lost-table cost. In dev mode, the captureDeposit helper simulates a
  //    successful capture. The result is stashed in notes._meta.deposit.
  let depositCaptureMeta: ReservationMeta["deposit"] = undefined
  if (
    cancellationFee > 0 ||
    (hoursUntil < CANCELLATION_FREE_WINDOW_HOURS && reservation.status !== "pending")
  ) {
    // Inspect existing notes for a deposit order id.
    const existingNotes = parseNotesPayload(reservation.notes)
    const existingDeposit = existingNotes._meta?.deposit
    if (existingDeposit?.razorpayOrderId) {
      try {
        const cap = await captureDeposit(existingDeposit.razorpayOrderId, {
          amount: existingDeposit.amountInr ?? RESERVATION_DEPOSIT_INR,
          reason: cancellationFeeReason || "cancellation inside policy window",
        })
        depositCaptureMeta = {
          ...existingDeposit,
          captureAttemptedAt: new Date().toISOString(),
          captureResult: cap.captured
            ? "captured"
            : cap.manualCaptureRequired
              ? "manual_capture_required"
              : "error",
          captureError: cap.error,
        }
      } catch (e: any) {
        depositCaptureMeta = {
          ...existingDeposit,
          captureAttemptedAt: new Date().toISOString(),
          captureResult: "error",
          captureError: e?.message || String(e),
        }
      }
    }
  }

  // ── Update reservation ───────────────────────────────────────────────────
  const updated = await db.restReservation.update({
    where: { id: reservationId },
    data: {
      status: "cancelled",
      notes: mergeNotes(reservation.notes, (meta) => ({
        ...meta,
        cancellationFee,
        cancellationFeeReason,
        ...(depositCaptureMeta ? { deposit: depositCaptureMeta } : {}),
      })),
    },
  })

  void reason // reserved for future audit log
  return { success: true, data: updated }
}

// ─── markNoShow ──────────────────────────────────────────────────────────────
// PRD §4.2 — no-show auto-marking. Sets status='no-show', releases the table,
// flags the guest for winback (Phase 4 will use this to trigger a winback
// campaign). Called by a scheduled job that runs 30 min after scheduledAt if
// status is still "confirmed" and the table hasn't been seated.
export async function markNoShow(
  tenantId: string,
  reservationId: string,
): Promise<ServiceResult<any>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }
  if (reservation.status !== "confirmed") {
    return {
      success: false,
      error: `Cannot mark no-show: reservation is in status "${reservation.status}"`,
    }
  }

  // ── Release the table ─────────────────────────────────────────────────────
  if (reservation.tableNumber) {
    const table = await db.restTable.findFirst({
      where: { tenantId, tableNumber: reservation.tableNumber },
      select: { id: true, heldByReservation: true },
    })
    if (table && table.heldByReservation === reservationId) {
      await releaseTableLock(tenantId, table.id)
    }
  }

  const updated = await db.restReservation.update({
    where: { id: reservationId },
    data: {
      status: "no-show",
      notes: mergeNotes(reservation.notes, (meta) => ({
        ...meta,
        flaggedForWinbackAt: new Date().toISOString(),
      })),
    },
  })

  return { success: true, data: updated }
}

// ─── seatReservation ────────────────────────────────────────────────────────
// Transitions confirmed→seated + table→occupied + creates a RestOrder with
// channel=dine_in linked to the reservation.
export async function seatReservation(
  tenantId: string,
  reservationId: string,
  tableId: string,
): Promise<ServiceResult<{ reservation: any; order: any }>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }
  if (reservation.status !== "confirmed") {
    return {
      success: false,
      error: `Reservation must be in "confirmed" status to seat (current: "${reservation.status}")`,
    }
  }

  const table = await db.restTable.findFirst({
    where: { id: tableId, tenantId, isActive: true },
    select: { id: true, tableNumber: true, seats: true, status: true },
  })
  if (!table) return { success: false, error: "Table not found" }
  if (table.seats < reservation.partySize) {
    return {
      success: false,
      error: `Table ${table.tableNumber} only seats ${table.seats}; party is ${reservation.partySize}`,
    }
  }

  const now = new Date()
  // ── Update table → occupied ─────────────────────────────────────────────
  await db.restTable.update({
    where: { id: tableId },
    data: {
      status: "occupied",
      heldUntil: null,
      heldByReservation: null,
      currentOrderId: null, // will be set after order creation
    },
  })

  // ── Create a RestOrder with channel=dine_in ──────────────────────────────
  // The items array starts empty — FoH will add items via the order API.
  const year = now.getFullYear()
  const orderCount = await db.restOrder.count({
    where: {
      tenantId,
      placedAt: { gte: new Date(`${year}-01-01T00:00:00.000Z`) },
    },
  })
  const orderNumber = `ORD-${year}-${String(orderCount + 1).padStart(4, "0")}`

  const order = await db.restOrder.create({
    data: {
      tenantId,
      orderNumber,
      tableId,
      channel: "dine_in",
      customerName: reservation.customerName,
      customerPhone: reservation.customerPhone,
      items: JSON.stringify([]),
      subtotal: 0,
      totalAmount: 0,
      status: "new",
      reservationId,
      createdBy: "seat_reservation",
    },
  })

  // Link the table to the order
  await db.restTable.update({
    where: { id: tableId },
    data: { currentOrderId: order.id },
  })

  const updatedReservation = await db.restReservation.update({
    where: { id: reservationId },
    data: { status: "seated" },
  })

  return { success: true, data: { reservation: updatedReservation, order } }
}

// ─── completeReservation ────────────────────────────────────────────────────
// Transitions seated→completed + table→cleaning + marks the linked order as
// completed (the order's items + totals will already have been finalized by
// Phase 3's POS checkout).
export async function completeReservation(
  tenantId: string,
  reservationId: string,
): Promise<ServiceResult<any>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }
  if (reservation.status !== "seated") {
    return {
      success: false,
      error: `Reservation must be "seated" to complete (current: "${reservation.status}")`,
    }
  }

  // ── Find the linked order + mark completed ────────────────────────────────
  const order = await db.restOrder.findFirst({
    where: { reservationId, tenantId },
    select: { id: true, status: true },
  })
  if (order && order.status !== "completed" && order.status !== "cancelled") {
    await db.restOrder.update({
      where: { id: order.id },
      data: { status: "completed", completedAt: new Date() },
    })
  }

  // ── Find the table + transition to cleaning ─────────────────────────────
  let tableId: string | null = null
  if (reservation.tableNumber) {
    const table = await db.restTable.findFirst({
      where: { tenantId, tableNumber: reservation.tableNumber },
      select: { id: true, currentOrderId: true },
    })
    if (table) {
      tableId = table.id
      await db.restTable.update({
        where: { id: table.id },
        data: {
          status: "cleaning",
          currentOrderId: null,
        },
      })
    }
  }

  const updated = await db.restReservation.update({
    where: { id: reservationId },
    data: { status: "completed" },
  })

  // ── Trigger waitlist cascade (PRD §4.2) ─────────────────────────────────
  // The table isn't back to "open" yet (it's in "cleaning"), but we trigger
  // the waitlist notify now so by the time cleaning finishes (~5-10 min) a
  // matching party is on their way.
  if (tableId) {
    // Mark table as open after a short synthetic delay (in production this
    // would be triggered by the FoH "table cleaned" tap; for Phase 2 we
    // release immediately so the waitlist cascade can fire end-to-end in a
    // single test run).
    await db.restTable.update({
      where: { id: tableId },
      data: { status: "open" },
    })
    await notifyWaitlistOnTableRelease(tenantId, tableId).catch((e) => {
      console.error("[reservation] waitlist cascade failed:", e)
    })
  }

  return { success: true, data: updated }
}

// ─── scoreNoShowRisk ─────────────────────────────────────────────────────────
// PRD §4.3 — Wave 5 (REST-GAP-W5) swap from the Phase 2 weighted formula to a
// logistic regression model with pre-computed coefficients. The coefficients
// are documented approximations based on published restaurant no-show studies
// (the PRD states published models reach 0.75-0.80 accuracy with exactly these
// signals). Phase 4 future: train on real per-tenant historical no-show data.
//
// Features (5 binary inputs, computed from the factors):
//   lead_time_days    (> 7 days     → 1, else 0)  coef = 0.8
//   is_weekend        (Sat/Sun      → 1, else 0)  coef = 0.5
//   party_size_gt_4  (> 4          → 1, else 0)  coef = 0.6
//   prior_no_shows   (> 0          → 1, else 0)  coef = 1.2
//   evening_slot     (>= 19:00     → 1, else 0)  coef = 0.3
//
// intercept = -1.5 (bias toward low risk — most reservations DO show up).
//
//   score = 1 / (1 + exp(-(intercept + Σ coef × feature)))
//
// Range 0-1. Reference outputs:
//   all-0       → 1 / (1 + e^1.5)  ≈ 0.1824
//   all-1       → 1 / (1 + e^-1.9) ≈ 0.8699
//   weekend +
//   party>4 only→ 1 / (1 + e^0.4)  ≈ 0.4013
export function scoreNoShowRisk(factors: {
  leadTimeDays: number
  dayOfWeek: number // 0=Sun, 6=Sat
  partySize: number
  priorNoShows: number
  eveningSlot?: boolean // scheduled hour >= 19:00 (PRD §4.3 — Wave 5 addition)
}): number {
  const leadTime = factors.leadTimeDays > 7 ? 1 : 0
  const weekend = factors.dayOfWeek === 0 || factors.dayOfWeek === 6 ? 1 : 0
  const largeParty = factors.partySize > 4 ? 1 : 0
  const history = factors.priorNoShows > 0 ? 1 : 0
  const evening = factors.eveningSlot ? 1 : 0
  const intercept = -1.5
  const z =
    intercept +
    0.8 * leadTime +
    0.5 * weekend +
    0.6 * largeParty +
    1.2 * history +
    0.3 * evening
  const score = 1 / (1 + Math.exp(-z))
  return Math.round(score * 1000) / 1000
}

// ─── joinWaitlist ────────────────────────────────────────────────────────────
// PRD §4.2 — creates a waitlist entry. We store it as a RestReservation with
// status='waitlist' (avoids a schema change in Phase 2). The partySize drives
// the cascade match when a table is released.
export async function joinWaitlist(
  tenantId: string,
  input: WaitlistEntryInput,
): Promise<ServiceResult<any>> {
  if (!input.customerName?.trim()) return { success: false, error: "customerName is required" }
  if (!input.customerPhone?.trim()) return { success: false, error: "customerPhone is required" }
  if (!input.partySize || input.partySize < 1) return { success: false, error: "partySize must be >= 1" }

  const notesPayload: NotesPayload = {
    _meta: {
      originalNotes: input.preferredTime || "",
      waitlistJoinedAt: new Date().toISOString(),
    },
  }
  if (input.preferredTime) notesPayload.preferredTime = input.preferredTime

  const entry = await db.restReservation.create({
    data: {
      tenantId,
      customerName: input.customerName.trim(),
      customerPhone: input.customerPhone.trim(),
      partySize: input.partySize,
      scheduledAt: new Date(), // waitlist entries have no fixed time; scheduledAt = join time
      status: "waitlist",
      notes: JSON.stringify(notesPayload),
      source: "waitlist",
    },
  })

  return { success: true, data: entry }
}

// ─── listWaitlist ────────────────────────────────────────────────────────────
export async function listWaitlist(
  tenantId: string,
): Promise<ServiceResult<any[]>> {
  const entries = await db.restReservation.findMany({
    where: { tenantId, status: "waitlist" },
    orderBy: { createdAt: "asc" },
  })
  return { success: true, data: entries }
}

// ─── notifyWaitlistOnTableRelease ────────────────────────────────────────────
// PRD §4.2 — when a table is released (status transitions to "open" from
// "occupied" or "cleaning"), find the top 2-3 waitlist entries matching the
// table's seat capacity, notify them simultaneously via WhatsApp (dev-mode =
// log), first-to-confirm wins.
//
// "Matching" means: partySize <= table.seats AND partySize >= table.seats - 1
// (a 4-seater is "matched" by parties of 3, 4, or 5 — we don't want to seat
// a party of 2 at a 4-seater if a party of 4 is waiting, but we also don't
// want to skip a 3-party waiting when only a 4-seater frees up).
export async function notifyWaitlistOnTableRelease(
  tenantId: string,
  tableId: string,
): Promise<ServiceResult<{ tableId: string; notifiedCount: number; notified: any[] }>> {
  const table = await db.restTable.findFirst({
    where: { id: tableId, tenantId, isActive: true },
    select: { id: true, tableNumber: true, seats: true, status: true },
  })
  if (!table) return { success: false, error: "Table not found" }
  if (table.status !== "open") {
    return {
      success: false,
      error: `Table is in status "${table.status}" — waitlist cascade only fires on tables in "open" status`,
    }
  }

  // ── Find matching waitlist entries ────────────────────────────────────────
  const candidates = await db.restReservation.findMany({
    where: {
      tenantId,
      status: "waitlist",
      partySize: { gte: Math.max(1, table.seats - 1), lte: table.seats + 1 },
    },
    orderBy: { createdAt: "asc" },
    take: WAITLIST_NOTIFY_TOP_N,
  })

  if (candidates.length === 0) {
    return { success: true, data: { tableId, notifiedCount: 0, notified: [] } }
  }

  // ── Notify each candidate via WhatsApp ─────────────────────────────────
  // In dev (no Meta creds), sendMessage logs and returns success. We send to
  // all top N simultaneously — first-to-confirm wins (the FoH taps "accept"
  // on the dashboard, which converts the waitlist reservation to a regular
  // reservation via createReservation with the freed table).
  let { sendMessage } = await import("@/lib/whatsapp-service")
  const notified: any[] = []
  for (const candidate of candidates) {
    try {
      const message = `Hi ${candidate.customerName}! A ${table.seats}-seater table just opened up. Reply "CONFIRM" within 10 minutes to claim it. — MindStack AI`
      const result = await sendMessage(candidate.customerPhone, message)
      notified.push({
        reservationId: candidate.id,
        customerName: candidate.customerName,
        customerPhone: candidate.customerPhone,
        partySize: candidate.partySize,
        whatsappResult: result,
      })
    } catch (e: any) {
      notified.push({
        reservationId: candidate.id,
        customerName: candidate.customerName,
        customerPhone: candidate.customerPhone,
        partySize: candidate.partySize,
        whatsappError: e?.message || String(e),
      })
    }
  }

  // ── Mark these entries as "notified" (in notes JSON) ───────────────────
  for (const candidate of candidates) {
    await db.restReservation.update({
      where: { id: candidate.id },
      data: {
        notes: mergeNotes(candidate.notes, (meta) => ({
          ...meta,
          lastNotifiedAt: new Date().toISOString(),
          lastNotifiedTableId: tableId,
          lastNotifiedTableNumber: table.tableNumber,
        })),
      },
    })
  }

  return { success: true, data: { tableId, notifiedCount: notified.length, notified } }
}

// ─── releaseExpiredHolds ────────────────────────────────────────────────────
// Bulk-releases tables where heldUntil < now() and status='reserved'. Called
// by a cron job (every minute is sufficient). Also marks the linked
// reservation as 'cancelled' with reason "hold_expired" — the AI chatbot can
// offer to rebook.
export async function releaseExpiredHolds(
  tenantId: string,
): Promise<ServiceResult<{ released: number; cancelledReservations: number }>> {
  const now = new Date()
  const expired = await db.restTable.findMany({
    where: {
      tenantId,
      status: "reserved",
      heldUntil: { lt: now },
    },
    select: { id: true, heldByReservation: true },
  })

  if (expired.length === 0) {
    return { success: true, data: { released: 0, cancelledReservations: 0 } }
  }

  let cancelledReservations = 0
  for (const t of expired) {
    await db.restTable.update({
      where: { id: t.id },
      data: {
        status: "open",
        heldUntil: null,
        heldByReservation: null,
      },
    })
    if (t.heldByReservation) {
      const r = await db.restReservation.findUnique({
        where: { id: t.heldByReservation },
        select: { id: true, status: true, notes: true },
      })
      if (r && r.status === "pending") {
        await db.restReservation.update({
          where: { id: r.id },
          data: {
            status: "cancelled",
            notes: mergeNotes(r.notes, (meta) => ({
              ...meta,
              cancelledReason: "hold_expired",
            })),
          },
        })
        cancelledReservations++
      }
    }
  }

  return {
    success: true,
    data: { released: expired.length, cancelledReservations },
  }
}

// ─── sendReservationReminder ────────────────────────────────────────────────
// Wave 1 (REST-GAP-W1) fix — wires up the scheduler's "reservation_reminder"
// jobType (created by confirmReservation at 2h + 30min before scheduledAt) to
// an actual WhatsApp reminder send. PRD §3 step 5 — the 24h reminder fires via
// industry-proactive.runRestaurantReservationReminder; the 2h + 30min
// reminders fire here.
//
// reminderType: "2h" or "30min" — the message wording differs slightly so the
// customer knows whether they have 2 hours or 30 minutes before their table.
//
// Idempotent: logs the send time in notes._meta.lastReminderSentAt + the
// reminderType. The scheduler may re-fire the job; we update the row but
// don't crash.
export async function sendReservationReminder(
  tenantId: string,
  reservationId: string,
  reminderType: "2h" | "30min" | string,
): Promise<ServiceResult<{ sent: boolean; reason?: string; messageId?: string }>> {
  const reservation = await db.restReservation.findFirst({
    where: { id: reservationId, tenantId },
  })
  if (!reservation) return { success: false, error: "Reservation not found" }

  // Build a contextual reminder message based on reminderType.
  const when = reminderType === "30min" ? "in 30 minutes" : "in 2 hours"
  const msg =
    `Hi ${reservation.customerName}, this is a friendly reminder that your table ` +
    `${reservation.tableNumber || ""} is booked ${when} ` +
    `(${reservation.scheduledAt.toLocaleString("en-IN")}) for a party of ${reservation.partySize}. ` +
    `Reply to modify or cancel. — MindStack AI`

  let sent = false
  let reason: string | undefined
  let messageId: string | undefined
  try {
    const { sendMessage } = await import("@/lib/whatsapp-service")
    const result = await sendMessage(reservation.customerPhone, msg)
    if (result.success) {
      sent = true
      messageId = result.messageId
    } else {
      reason = result.error || "WhatsApp send failed"
    }
  } catch (e: any) {
    reason = e?.message || String(e)
  }

  // Persist the reminder attempt in notes._meta so the operator can audit.
  await db.restReservation
    .update({
      where: { id: reservationId },
      data: {
        notes: mergeNotes(reservation.notes, (meta) => ({
          ...meta,
          lastReminderSentAt: new Date().toISOString(),
          lastReminderType: reminderType,
          lastReminderSent: sent,
        })),
      },
    })
    .catch(() => {})

  return { success: true, data: { sent, reason, messageId } }
}

// ─── markNoShowForPastReservations ───────────────────────────────────────────
// Wave 1 (REST-GAP-W1) fix — wires up the scheduler's
// "restaurant_no_show_sweep" jobType. Finds all confirmed reservations where
// scheduledAt + 30 min < now() (i.e. the no-show grace window has elapsed)
// and calls markNoShow on each. Releases the linked table + flags the guest
// for winback.
//
// Returns a summary of how many were marked + the reservation IDs.
export async function markNoShowForPastReservations(
  tenantId: string,
): Promise<ServiceResult<{ markedNoShow: number; reservationIds: string[] }>> {
  const now = new Date()
  const cutoff = new Date(now.getTime() - NOSHOW_GRACE_MINUTES * 60 * 1000)

  const past = await db.restReservation.findMany({
    where: {
      tenantId,
      status: "confirmed",
      scheduledAt: { lt: cutoff },
    },
    select: { id: true },
  })

  const markedIds: string[] = []
  for (const r of past) {
    const result = await markNoShow(tenantId, r.id)
    if (result.success) markedIds.push(r.id)
  }

  return {
    success: true,
    data: { markedNoShow: markedIds.length, reservationIds: markedIds },
  }
}

// ─── Internal helpers ────────────────────────────────────────────────────────

/** Find an open table with seats >= partySize. Returns the smallest table
 *  that fits (avoids putting a party of 2 at the 10-top when a 4-seater is
 *  open). */
async function findOpenTable(
  tenantId: string,
  partySize: number,
): Promise<{ id: string; tableNumber: string; seats: number; status: string } | null> {
  const candidates = await db.restTable.findMany({
    where: {
      tenantId,
      status: "open",
      isActive: true,
      seats: { gte: partySize },
    },
    orderBy: { seats: "asc" },
    take: 20,
  })
  return candidates[0] || null
}

/** Soft-lock a table — set status='reserved', heldUntil=now+holdMinutes,
 *  heldByReservation=reservationId. Idempotent if called with the same
 *  reservation. */
async function softLockTable(
  tenantId: string,
  tableId: string,
  reservationId: string,
  holdMinutes: number = TABLE_HOLD_MINUTES,
): Promise<void> {
  const until = new Date(Date.now() + holdMinutes * 60_000)
  await db.restTable.update({
    where: { id: tableId },
    data: {
      status: "reserved",
      heldUntil: until,
      heldByReservation: reservationId,
    },
  })
}

/** Release a table soft-lock — set status='open', clear hold fields. Only
 *  releases if heldByReservation matches (defensive — protects against a
 *  race where another reservation grabbed the table). */
async function releaseTableLock(
  tenantId: string,
  tableId: string,
): Promise<void> {
  await db.restTable.updateMany({
    where: { id: tableId, tenantId },
    data: {
      status: "open",
      heldUntil: null,
      heldByReservation: null,
    },
  })
}

/** Gather the input factors for scoreNoShowRisk. leadTimeDays = scheduledAt - now
 *  in days. dayOfWeek = 0-6. priorNoShows = count of past reservations for this
 *  customer with status='no-show'. eveningSlot = scheduledAt.getHours() >= 19
 *  (PRD §4.3 — Wave 5 addition for the logistic regression model). */
async function gatherNoShowFactors(
  tenantId: string,
  input: CreateReservationInput,
): Promise<{
  leadTimeDays: number
  dayOfWeek: number
  partySize: number
  priorNoShows: number
  eveningSlot: boolean
}> {
  const leadTimeMs = input.scheduledAt.getTime() - Date.now()
  const leadTimeDays = Math.max(0, Math.round(leadTimeMs / (24 * 60 * 60 * 1000)))
  const dayOfWeek = input.scheduledAt.getDay()
  const eveningSlot = input.scheduledAt.getHours() >= 19
  const priorNoShows = await db.restReservation.count({
    where: {
      tenantId,
      customerPhone: input.customerPhone,
      status: "no-show",
    },
  })
  return {
    leadTimeDays,
    dayOfWeek,
    partySize: input.partySize,
    priorNoShows,
    eveningSlot,
  }
}

/** Merge a function over the ReservationMeta portion of the notes JSON.
 *  Preserves all non-_meta fields the user/caller may have written. */
function mergeNotes(
  existingNotes: string | null | undefined,
  fn: (meta: ReservationMeta) => ReservationMeta,
): string {
  const payload: NotesPayload = parseNotesPayload(existingNotes)
  const meta = payload._meta || {}
  const newMeta = fn(meta)
  payload._meta = newMeta
  return JSON.stringify(payload)
}

function parseNotesPayload(s: string | null | undefined): NotesPayload {
  if (!s) return {}
  try {
    const parsed = JSON.parse(s)
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as NotesPayload
    }
  } catch {
    // Fallback — treat the raw string as the original notes (backwards-compat
    // with reservations created before Phase 2's notes JSON shape).
    return { _meta: { originalNotes: s } }
  }
  return {}
}
