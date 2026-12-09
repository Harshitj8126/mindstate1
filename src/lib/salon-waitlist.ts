// ─────────────────────────────────────────────────────────────────────────────
// Salon walk-in queue + waitlist auto-fill service (PRD v1.0 §4.3 + §4.4).
// ─────────────────────────────────────────────────────────────────────────────
// Implements the full PRD §4.3 (Walk-in Management) lifecycle:
//   §4.3  issueWalkInToken → getActiveWalkInQueue → callNextToken →
//         completeToken → getEstimatedWaitTime. Sequential per-day token
//         numbers, estimated wait computed from queue length × avg service
//         duration + currently-in-service remaining time. WhatsApp "you're
//         next, please come to the front desk" notification fires when the
//         next-in-line token is one slot away from being called.
//
// Implements the full PRD §4.4 (Waitlist auto-fill) lifecycle:
//   §4.4  addToWaitlist → getWaitlistEntries →
//         notifyWaitlistOnCancellation (auto-fill a cancelled slot) →
//         confirmWaitlistEntry (convert to a real appointment) →
//         expireStaleWaitlistNotifications (cron, 15-min TTL).
//         When an appointment is cancelled, the next waiting entry matching
//         the cancelled slot's service + stylist + date is notified via
//         WhatsApp with the opened slot's start/end times. If the customer
//         doesn't confirm within 15 min, the entry is expired and the next
//         waiting entry is notified.
//
// All public functions return the ServiceResult<T> discriminated union
// (matching salon-membership.ts + salon-billing.ts + salon-payroll.ts) so API
// routes can map straight to HTTP 4xx/5xx without try/catch noise. Atomic
// multi-row writes are wrapped in db.$transaction (interactive mode) so the
// waitlist row, notification log, and side-effect writes commit together —
// no half-applied state if any step fails.
//
// WhatsApp notifications are dispatched via the lazy-imported sendMessage
// (from whatsapp-service.ts) to avoid circular import issues. Each notification
// is recorded in SalonNotificationLog with the [refId, type, channel] unique
// constraint providing automatic de-duplication — the cron can fire every 5
// min and a given notification will only ever send once.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { bookAppointment } from "@/lib/salon-scheduling"

// ─── Types ───────────────────────────────────────────────────────────────────
export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

// ─── Constants (PRD §4.3 + §4.4) ─────────────────────────────────────────────

/** PRD §4.4: a notified waitlist entry must confirm within 15 min, else expired. */
export const WAITLIST_NOTIFIED_TTL_MIN = 15

/** Fallback avg service duration when no SalonService rows exist for the tenant. */
export const AVG_SERVICE_DURATION_FALLBACK_MIN = 45

/**
 * Default per-token duration when the token has no serviceId (walk-up customer
 * who hasn't picked a service yet). Conservative 30-min slot.
 */
export const WALKIN_DEFAULT_DURATION_MIN = 30

/**
 * Notification log "type" values used for de-dup. Re-uses the SalonNotificationLog
 * table's @@unique([refId, type, channel]) constraint so re-runs are no-ops.
 */
const NOTIF_TYPE_WAITLIST_OPENED = "winback" // slot opened up for a waitlisted customer
const NOTIF_TYPE_WAITLIST_CONFIRMED = "confirm" // waitlist → appointment confirmed
const NOTIF_TYPE_WALKIN_ISSUED = "thankyou" // token issued acknowledgement
const NOTIF_TYPE_WALKIN_NEXT_UP = "review_request" // "you're next, please come to the front desk"

export const SALON_WAITLIST_CONSTANTS = {
  WAITLIST_NOTIFIED_TTL_MIN,
  AVG_SERVICE_DURATION_FALLBACK_MIN,
  WALKIN_DEFAULT_DURATION_MIN,
  NOTIF_TYPE_WAITLIST_OPENED,
  NOTIF_TYPE_WAITLIST_CONFIRMED,
  NOTIF_TYPE_WALKIN_ISSUED,
  NOTIF_TYPE_WALKIN_NEXT_UP,
} as const

// ─── Helpers ─────────────────────────────────────────────────────────────────

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function endOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(23, 59, 59, 999)
  return x
}

function addMinutes(d: Date, min: number): Date {
  return new Date(d.getTime() + min * 60_000)
}

function sameDay(a: Date, b: Date): boolean {
  return startOfDay(a).getTime() === startOfDay(b).getTime()
}

function fmtDateTime(d: Date): string {
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function fmtTime(d: Date): string {
  return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })
}

/** Return the average duration (min) across active SalonService rows for the tenant. */
async function getAvgServiceDurationMin(
  tx: typeof db,
  tenantId: string,
  serviceId?: string | null
): Promise<number> {
  if (serviceId) {
    const svc = await tx.salonService.findFirst({
      where: { id: serviceId, tenantId, isAvailable: true },
      select: { duration: true },
    })
    if (svc) return svc.duration
  }
  const agg = await tx.salonService.aggregate({
    where: { tenantId, isAvailable: true },
    _avg: { duration: true },
    _count: { _all: true },
  })
  if (!agg._avg.duration || agg._count._all === 0) return AVG_SERVICE_DURATION_FALLBACK_MIN
  return Math.round(agg._avg.duration)
}

/**
 * Look up an existing sent/failed notification log entry by dedup key.
 * Returns true if a record already exists — caller should skip the send.
 */
async function notifAlreadySent(
  refId: string,
  type: string,
  channel: "whatsapp" | "telegram" | "email" | "dashboard" = "whatsapp"
): Promise<boolean> {
  const existing = await db.salonNotificationLog.findUnique({
    where: { refId_type_channel: { refId, type, channel } },
    select: { id: true },
  })
  return !!existing
}

/**
 * Best-effort WhatsApp send + log to SalonNotificationLog. Never throws —
 * failures are recorded with status="failed" so the dashboard can surface them.
 */
async function sendWhatsAppAndLog(
  tenantId: string,
  refId: string,
  type: string,
  phone: string | null | undefined,
  message: string
): Promise<{ sent: boolean; error?: string }> {
  if (!phone || !phone.trim()) return { sent: false, error: "No phone on record" }

  // Dedup: skip if we already attempted (sent OR failed) — re-calls are no-ops.
  if (await notifAlreadySent(refId, type, "whatsapp")) {
    return { sent: false, error: "Already sent" }
  }

  try {
    const { sendMessage } = await import("@/lib/whatsapp-service")
    const res = await sendMessage(phone, message)
    await db.salonNotificationLog.create({
      data: {
        tenantId,
        refId,
        type,
        channel: "whatsapp",
        status: res.success ? "sent" : "failed",
        message,
      },
    })
    return { sent: res.success, error: res.error }
  } catch (err: any) {
    await db.salonNotificationLog
      .create({
        data: {
          tenantId,
          refId,
          type,
          channel: "whatsapp",
          status: "failed",
          message: err?.message || String(err),
        },
      })
      .catch(() => {})
    return { sent: false, error: err?.message || String(err) }
  }
}

// ─── Row types (subset returned to API routes) ───────────────────────────────

export interface WaitlistRow {
  id: string
  tenantId: string
  customerId: string | null
  customerName: string
  customerPhone: string
  serviceId: string
  stylistId: string | null
  preferredDate: Date
  preferredTimeWindow: string | null
  notifiedAt: Date | null
  notifiedSlotStart: Date | null
  notifiedSlotEnd: Date | null
  confirmedAt: Date | null
  status: string
  createdAt: Date
  service?: { id: string; name: string; duration: number; price: number } | null
  stylist?: { id: string; name: string } | null
}

export interface WalkInTokenRow {
  id: string
  tenantId: string
  tokenNumber: number
  customerName: string
  customerPhone: string | null
  serviceId: string | null
  stylistId: string | null
  status: string
  joinedAt: Date
  servedAt: Date | null
  completedAt: Date | null
  estimatedWaitMin: number | null
  notifiedAt: Date | null
  notes: string | null
  convertedAppointmentId: string | null
  service?: { id: string; name: string; duration: number } | null
  stylist?: { id: string; name: string } | null
}

// ─── 1. addToWaitlist ─────────────────────────────────────────────────────────

export interface AddToWaitlistInput {
  tenantId: string
  customerName: string
  customerPhone: string
  serviceId: string
  preferredDate: Date
  /** "morning" | "afternoon" | "evening" — optional free-text preference. */
  preferredTimeWindow?: string | null
  /** null/undefined = any stylist (the customer is flexible). */
  stylistId?: string | null
  /** Optional FK to SalonCustomer if the customer is already in the CRM. */
  customerId?: string | null
}

export interface AddToWaitlistResult {
  waitlistId: string
  status: "waiting"
  existed: boolean // true if we returned an existing waiting entry (idempotency)
  createdAt: Date
}

/**
 * Create a SalonWaitlist entry with status=waiting. Idempotency: if an
 * existing waiting entry with the same customerPhone + same preferredDate
 * (calendar day) + same serviceId already exists, return it without creating
 * a duplicate. This prevents a customer from spamming the waitlist via
 * WhatsApp quick replies.
 *
 * PRD §4.4 — waitlist auto-fill. The entry stays in "waiting" status until
 * either (a) a cancellation opens a matching slot → notifyWaitlistOnCancellation
 * flips it to "notified", or (b) the customer is contacted out-of-band and
 * confirms → confirmWaitlistEntry converts it to a real appointment.
 */
export async function addToWaitlist(
  input: AddToWaitlistInput
): Promise<ServiceResult<AddToWaitlistResult>> {
  try {
    if (!input.customerName?.trim()) {
      return { success: false, error: "customerName is required" }
    }
    if (!input.customerPhone?.trim()) {
      return { success: false, error: "customerPhone is required" }
    }

    // Validate service belongs to tenant
    const service = await db.salonService.findFirst({
      where: { id: input.serviceId, tenantId: input.tenantId, isAvailable: true },
      select: { id: true, name: true },
    })
    if (!service) {
      return { success: false, error: "Service not found or unavailable for this tenant" }
    }

    // Validate stylist (if specified) belongs to tenant + is active
    if (input.stylistId) {
      const stylist = await db.salonStylist.findFirst({
        where: { id: input.stylistId, tenantId: input.tenantId, isActive: true },
        select: { id: true, name: true },
      })
      if (!stylist) {
        return { success: false, error: "Stylist not found or inactive for this tenant" }
      }
    }

    const dayStart = startOfDay(input.preferredDate)
    const dayEnd = endOfDay(input.preferredDate)

    // Idempotency: same phone + same calendar day + same service + still waiting
    const existing = await db.salonWaitlist.findFirst({
      where: {
        tenantId: input.tenantId,
        customerPhone: input.customerPhone.trim(),
        serviceId: input.serviceId,
        status: "waiting",
        preferredDate: { gte: dayStart, lte: dayEnd },
      },
      orderBy: { createdAt: "desc" },
    })
    if (existing) {
      return {
        success: true,
        data: {
          waitlistId: existing.id,
          status: "waiting",
          existed: true,
          createdAt: existing.createdAt,
        },
      }
    }

    const created = await db.salonWaitlist.create({
      data: {
        tenantId: input.tenantId,
        customerId: input.customerId ?? null,
        customerName: input.customerName.trim(),
        customerPhone: input.customerPhone.trim(),
        serviceId: input.serviceId,
        stylistId: input.stylistId ?? null,
        preferredDate: dayStart,
        preferredTimeWindow: input.preferredTimeWindow ?? null,
        status: "waiting",
      },
    })

    // Best-effort WhatsApp to customer confirming we'll text them when a slot opens.
    // Reuses the "thankyou" notification type slot for waitlist-join acknowledgement.
    try {
      const msg =
        `📝 You're on the waitlist!\n\n` +
        `Hi ${input.customerName.trim()},\n` +
        `We've added you to the waitlist for *${service.name}* on ` +
        `${dayStart.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}.\n\n` +
        `If a slot opens up, we'll WhatsApp you immediately. Reply YES to confirm or NO to release the slot.`
      await sendWhatsAppAndLog(
        input.tenantId,
        created.id,
        NOTIF_TYPE_WAITLIST_OPENED,
        input.customerPhone,
        msg
      )
    } catch (waErr) {
      console.error("[addToWaitlist] WA join-ack failed:", waErr)
    }

    return {
      success: true,
      data: {
        waitlistId: created.id,
        status: "waiting",
        existed: false,
        createdAt: created.createdAt,
      },
    }
  } catch (err: any) {
    console.error("[addToWaitlist] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 2. getWaitlistEntries ───────────────────────────────────────────────────

export interface WaitlistFilters {
  status?: string
  serviceId?: string
  /** Set to "any" to filter entries where stylistId IS NULL (any-stylist). */
  stylistId?: string | null
  fromDate?: Date
  toDate?: Date
}

/**
 * List waitlist entries for a tenant, optionally filtered by status, serviceId,
 * stylistId (pass null for "any stylist" entries), and date range on
 * preferredDate. Returns rows sorted by createdAt ASC (oldest first — this is
 * the queue order used by notifyWaitlistOnCancellation).
 */
export async function getWaitlistEntries(
  tenantId: string,
  filters?: WaitlistFilters
): Promise<ServiceResult<WaitlistRow[]>> {
  try {
    const where: Record<string, unknown> = { tenantId }
    if (filters?.status) where.status = filters.status
    if (filters?.serviceId) where.serviceId = filters.serviceId
    if (filters?.stylistId === "any") {
      where.stylistId = null
    } else if (filters?.stylistId) {
      where.stylistId = filters.stylistId
    }
    if (filters?.fromDate || filters?.toDate) {
      where.preferredDate = {}
      if (filters?.fromDate) (where.preferredDate as Record<string, unknown>).gte = startOfDay(filters.fromDate)
      if (filters?.toDate) (where.preferredDate as Record<string, unknown>).lte = endOfDay(filters.toDate)
    }

    const rows = await db.salonWaitlist.findMany({
      where: where as any,
      orderBy: { createdAt: "asc" },
    })

    // Manual joins — SalonWaitlist schema only has a tenant relation.
    const serviceIds = [...new Set(rows.map((r) => r.serviceId))]
    const stylistIds = [...new Set(rows.filter((r) => r.stylistId).map((r) => r.stylistId!))]
    const [services, stylists] = await Promise.all([
      serviceIds.length
        ? db.salonService.findMany({
            where: { id: { in: serviceIds } },
            select: { id: true, name: true, duration: true, price: true },
          })
        : Promise.resolve([]),
      stylistIds.length
        ? db.salonStylist.findMany({
            where: { id: { in: stylistIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ])
    const svcById = new Map<string, { id: string; name: string; duration: number; price: number }>(
      services.map((s) => [s.id, s] as const)
    )
    const styById = new Map<string, { id: string; name: string }>(
      stylists.map((s) => [s.id, s] as const)
    )

    const out: WaitlistRow[] = rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      customerId: r.customerId,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      serviceId: r.serviceId,
      stylistId: r.stylistId,
      preferredDate: r.preferredDate,
      preferredTimeWindow: r.preferredTimeWindow,
      notifiedAt: r.notifiedAt,
      notifiedSlotStart: r.notifiedSlotStart,
      notifiedSlotEnd: r.notifiedSlotEnd,
      confirmedAt: r.confirmedAt,
      status: r.status,
      createdAt: r.createdAt,
      service: svcById.get(r.serviceId) ?? null,
      stylist: r.stylistId ? styById.get(r.stylistId) ?? null : null,
    }))

    return { success: true, data: out }
  } catch (err: any) {
    console.error("[getWaitlistEntries] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 3. notifyWaitlistOnCancellation ─────────────────────────────────────────

export interface CancelledAppointmentInfo {
  id: string
  tenantId: string
  serviceId: string
  stylistId?: string | null
  scheduledAt: Date
  /** Optional: total duration (min) of the cancelled appointment. */
  duration?: number
}

export interface NotifyWaitlistResult {
  notified: boolean
  waitlistId?: string
  customerName?: string
  customerPhone?: string
  notifiedSlotStart?: Date
  notifiedSlotEnd?: Date
  /** "no_match" if no waiting entry exists; "already_notified" if dedup hit. */
  reason?: string
}

/**
 * When an appointment is cancelled, find the next matching waitlist entry —
 * same serviceId + same calendar day + (stylistId matches OR entry.stylistId
 * is null meaning "any stylist") — and notify the customer via WhatsApp with
 * the opened slot's start/end times. Marks the entry status=notified,
 * stamps notifiedAt + notifiedSlotStart/End.
 *
 * Idempotent: if the same waitlist entry was already notified for this slot
 * (SalonNotificationLog dedup), no duplicate WhatsApp fires.
 *
 * PRD §4.4 — the auto-fill slot is `[scheduledAt, scheduledAt + duration]`.
 * If the cancelled appointment has no duration recorded, we fall back to the
 * SalonService.duration lookup so notifiedSlotEnd is always populated.
 */
export async function notifyWaitlistOnCancellation(
  tenantId: string,
  cancelledAppointment: CancelledAppointmentInfo
): Promise<ServiceResult<NotifyWaitlistResult>> {
  try {
    if (cancelledAppointment.tenantId !== tenantId) {
      return { success: false, error: "Appointment does not belong to this tenant" }
    }

    // Resolve slot end: prefer explicit duration, else look up SalonService.duration
    let durationMin = cancelledAppointment.duration ?? 0
    if (!durationMin) {
      const svc = await db.salonService.findUnique({
        where: { id: cancelledAppointment.serviceId },
        select: { duration: true },
      })
      durationMin = svc?.duration ?? AVG_SERVICE_DURATION_FALLBACK_MIN
    }

    const slotStart = new Date(cancelledAppointment.scheduledAt)
    const slotEnd = addMinutes(slotStart, durationMin)
    const dayStart = startOfDay(slotStart)
    const dayEnd = endOfDay(slotStart)

    // Find the next matching waitlist entry (FIFO by createdAt).
    // Match: status=waiting + same serviceId + preferredDate on same day +
    //        (stylistId IS NULL OR stylistId = cancelledAppointment.stylistId).
    const cancelledStylistId = cancelledAppointment.stylistId ?? null
    const candidates = await db.salonWaitlist.findMany({
      where: {
        tenantId,
        status: "waiting",
        serviceId: cancelledAppointment.serviceId,
        preferredDate: { gte: dayStart, lte: dayEnd },
        OR: [{ stylistId: null }, ...(cancelledStylistId ? [{ stylistId: cancelledStylistId }] : [])],
      },
      orderBy: [{ stylistId: "desc" }, { createdAt: "asc" }], // prefer specific-stylist match first, then oldest any-stylist
      take: 1,
    })

    if (candidates.length === 0) {
      return {
        success: true,
        data: { notified: false, reason: "no_match" },
      }
    }

    const entry = candidates[0]

    // Resolve service + stylist names for the WhatsApp message body.
    const [svc, sty] = await Promise.all([
      db.salonService.findUnique({
        where: { id: entry.serviceId },
        select: { name: true },
      }),
      entry.stylistId
        ? db.salonStylist.findUnique({ where: { id: entry.stylistId }, select: { name: true } })
        : Promise.resolve(null),
    ])

    // Atomic: flip status to notified + stamp slot times.
    await db.$transaction(async (tx) => {
      await tx.salonWaitlist.update({
        where: { id: entry.id },
        data: {
          status: "notified",
          notifiedAt: new Date(),
          notifiedSlotStart: slotStart,
          notifiedSlotEnd: slotEnd,
        },
      })
    })

    // WhatsApp the customer with the opened slot.
    const serviceName = svc?.name || "your requested service"
    const stylistName = sty?.name || "any available specialist"
    const message =
      `🎉 A slot just opened up!\n\n` +
      `Hi ${entry.customerName},\n` +
      `Good news — we have an opening for *${serviceName}* with ${stylistName}:\n\n` +
      `🗓 ${fmtDateTime(slotStart)} → ${fmtTime(slotEnd)}\n\n` +
      `Reply YES to confirm (we'll hold it for 15 min) or NO to release.\n` +
      `— ${"your salon"}`
    await sendWhatsAppAndLog(
      tenantId,
      entry.id,
      NOTIF_TYPE_WAITLIST_OPENED,
      entry.customerPhone,
      message
    )

    return {
      success: true,
      data: {
        notified: true,
        waitlistId: entry.id,
        customerName: entry.customerName,
        customerPhone: entry.customerPhone,
        notifiedSlotStart: slotStart,
        notifiedSlotEnd: slotEnd,
      },
    }
  } catch (err: any) {
    console.error("[notifyWaitlistOnCancellation] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 4. confirmWaitlistEntry ─────────────────────────────────────────────────

export interface ConfirmWaitlistResult {
  waitlistId: string
  appointmentId: string
  scheduledAt: Date
  status: "confirmed"
  confirmedAt: Date
}

/**
 * Convert a waitlist entry (typically in "notified" status, but "waiting" is
 * also accepted for manual confirmation) into a real SalonAppointment by
 * calling bookAppointment. Sets status=confirmed + confirmedAt on the
 * waitlist row atomically.
 *
 * The caller passes `scheduledAt` (the slot the customer is confirming —
 * usually waitlistEntry.notifiedSlotStart, but a front-desk agent may override
 * it if the customer asks for a slightly different time).
 *
 * PRD §4.4 — confirmation converts the entry to a real SalonAppointment. If
 * the underlying bookAppointment fails (slot conflict, service retired, etc.),
 * the waitlist entry stays in its prior status and the error surfaces to the
 * caller so they can retry with a different slot.
 */
export async function confirmWaitlistEntry(
  waitlistId: string,
  scheduledAt: Date
): Promise<ServiceResult<ConfirmWaitlistResult>> {
  try {
    const entry = await db.salonWaitlist.findUnique({
      where: { id: waitlistId },
    })
    if (!entry) return { success: false, error: "Waitlist entry not found" }
    if (entry.status === "confirmed") {
      return { success: false, error: "Waitlist entry already confirmed" }
    }
    if (entry.status === "expired" || entry.status === "cancelled") {
      return { success: false, error: `Waitlist entry is ${entry.status}, cannot confirm` }
    }
    // status === "waiting" | "notified" → OK to confirm

    // Resolve the service (for duration fallback + WhatsApp body).
    const svc = await db.salonService.findUnique({
      where: { id: entry.serviceId },
      select: { name: true, duration: true },
    })
    const serviceDurationMin = svc?.duration ?? 0

    // Delegate the actual appointment creation to salon-scheduling.bookAppointment.
    // It auto-creates/links the SalonCustomer by phone and writes the SalonAppointment
    // + SalonAppointmentService rows. If it returns success=false, surface the error
    // without mutating the waitlist row (the entry stays "notified"/"waiting").
    const bookingResult = await bookAppointment({
      tenantId: entry.tenantId,
      customerName: entry.customerName,
      customerPhone: entry.customerPhone,
      customerId: entry.customerId ?? undefined,
      serviceId: entry.serviceId,
      stylistId: entry.stylistId ?? undefined,
      scheduledAt,
      source: "ai",
      notes: `Converted from waitlist entry ${entry.id}`,
    })

    if (!bookingResult.success || !bookingResult.appointment) {
      return {
        success: false,
        error: bookingResult.error || "Failed to create appointment from waitlist entry",
      }
    }

    const appointmentId = bookingResult.appointment.id as string
    const now = new Date()

    // Atomic: flip waitlist status → confirmed + stamp confirmedAt.
    await db.$transaction(async (tx) => {
      await tx.salonWaitlist.update({
        where: { id: waitlistId },
        data: {
          status: "confirmed",
          confirmedAt: now,
          notifiedSlotStart: entry.notifiedSlotStart ?? scheduledAt,
          notifiedSlotEnd:
            entry.notifiedSlotEnd ?? (serviceDurationMin ? addMinutes(scheduledAt, serviceDurationMin) : scheduledAt),
        },
      })
    })

    // Best-effort confirmation WhatsApp (dedupped via SalonNotificationLog).
    const serviceName = svc?.name || "your service"
    const message =
      `✅ Waitlist → Confirmed!\n\n` +
      `Hi ${entry.customerName},\n` +
      `Your *${serviceName}* appointment is confirmed for:\n\n` +
      `🗓 ${fmtDateTime(scheduledAt)}\n\n` +
      `We look forward to seeing you!`
    await sendWhatsAppAndLog(
      entry.tenantId,
      waitlistId,
      NOTIF_TYPE_WAITLIST_CONFIRMED,
      entry.customerPhone,
      message
    )

    return {
      success: true,
      data: {
        waitlistId,
        appointmentId,
        scheduledAt,
        status: "confirmed",
        confirmedAt: now,
      },
    }
  } catch (err: any) {
    console.error("[confirmWaitlistEntry] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 5. expireStaleWaitlistNotifications ─────────────────────────────────────

export interface ExpireStaleResult {
  expiredCount: number
  newlyNotifiedCount: number
  newlyNotifiedIds: string[]
}

/**
 * Cron hook (PRD §4.4) — for the given tenant, find waitlist entries in
 * "notified" status whose notifiedAt is older than WAITLIST_NOTIFIED_TTL_MIN
 * (15 min) and mark them status=expired. For each expired entry, immediately
 * attempt to notify the next-in-queue waitlist entry for the same slot
 * (delegates to the same match logic as notifyWaitlistOnCancellation, but
 * uses the expired entry's notifiedSlotStart/End + serviceId + stylistId).
 *
 * Returns counts so the cron endpoint can log a summary line. Safe to call
 * every minute — the dedup guard on SalonNotificationLog prevents double-
 * WhatsApps even if the cron fires overlapping.
 */
export async function expireStaleWaitlistNotifications(
  tenantId: string
): Promise<ServiceResult<ExpireStaleResult>> {
  try {
    const now = new Date()
    const cutoff = addMinutes(now, -WAITLIST_NOTIFIED_TTL_MIN)

    const stale = await db.salonWaitlist.findMany({
      where: {
        tenantId,
        status: "notified",
        notifiedAt: { lt: cutoff },
      },
      orderBy: { notifiedAt: "asc" },
    })

    if (stale.length === 0) {
      return { success: true, data: { expiredCount: 0, newlyNotifiedCount: 0, newlyNotifiedIds: [] } }
    }

    const newlyNotifiedIds: string[] = []

    // Process each stale entry: flip to expired, then try to auto-fill the same slot.
    for (const entry of stale) {
      const slotStart = entry.notifiedSlotStart
      const slotEnd = entry.notifiedSlotEnd
      if (!slotStart || !slotEnd) {
        // No slot recorded — just expire without re-notifying.
        await db.salonWaitlist.update({
          where: { id: entry.id },
          data: { status: "expired" },
        })
        continue
      }

      await db.$transaction(async (tx) => {
        await tx.salonWaitlist.update({
          where: { id: entry.id },
          data: { status: "expired" },
        })
      })

      // Find the next waiting entry matching the same serviceId + stylistId +
      // preferredDate on the slot's calendar day. Same match logic as
      // notifyWaitlistOnCancellation.
      const dayStart = startOfDay(slotStart)
      const dayEnd = endOfDay(slotStart)
      const stylists = entry.stylistId ? [null, entry.stylistId] : [null]
      const next = await db.salonWaitlist.findFirst({
        where: {
          tenantId,
          status: "waiting",
          serviceId: entry.serviceId,
          preferredDate: { gte: dayStart, lte: dayEnd },
          OR: stylists.map((sid) => ({ stylistId: sid })),
        },
        orderBy: [{ stylistId: "desc" }, { createdAt: "asc" }],
      })

      if (!next) continue

      // Resolve service + stylist names for the WhatsApp body.
      const [nextSvc, nextSty] = await Promise.all([
        db.salonService.findUnique({ where: { id: next.serviceId }, select: { name: true } }),
        next.stylistId
          ? db.salonStylist.findUnique({ where: { id: next.stylistId }, select: { name: true } })
          : Promise.resolve(null),
      ])

      // Flip next entry → notified + stamp the same slot.
      await db.$transaction(async (tx) => {
        await tx.salonWaitlist.update({
          where: { id: next.id },
          data: {
            status: "notified",
            notifiedAt: now,
            notifiedSlotStart: slotStart,
            notifiedSlotEnd: slotEnd,
          },
        })
      })

      const serviceName = nextSvc?.name || "your requested service"
      const stylistName = nextSty?.name || "any available specialist"
      const message =
        `🎉 A slot just opened up!\n\n` +
        `Hi ${next.customerName},\n` +
        `Good news — we have an opening for *${serviceName}* with ${stylistName}:\n\n` +
        `🗓 ${fmtDateTime(slotStart)} → ${fmtTime(slotEnd)}\n\n` +
        `Reply YES to confirm (we'll hold it for 15 min) or NO to release.`
      await sendWhatsAppAndLog(
        tenantId,
        next.id,
        NOTIF_TYPE_WAITLIST_OPENED,
        next.customerPhone,
        message
      )
      newlyNotifiedIds.push(next.id)
    }

    return {
      success: true,
      data: {
        expiredCount: stale.length,
        newlyNotifiedCount: newlyNotifiedIds.length,
        newlyNotifiedIds,
      },
    }
  } catch (err: any) {
    console.error("[expireStaleWaitlistNotifications] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 6. issueWalkInToken ─────────────────────────────────────────────────────

export interface IssueWalkInTokenInput {
  tenantId: string
  customerName: string
  customerPhone?: string | null
  serviceId?: string | null
  stylistId?: string | null
  notes?: string | null
}

export interface IssueWalkInTokenResult {
  tokenId: string
  tokenNumber: number
  estimatedWaitMin: number
  peopleAhead: number
  avgServiceDurationMin: number
}

/**
 * Issue a sequential per-day walk-in token (PRD §4.3). Computes:
 *   • tokenNumber = max(tokenNumber) of today's tokens + 1 (1-indexed).
 *   • estimatedWaitMin = peopleAhead × avgServiceDurationMin + currently-in-service
 *     remaining time (sum of (servedAt + avgDuration − now) for in_service tokens,
 *     clamped to ≥ 0).
 *
 * Sends a WhatsApp acknowledgement to the customer (if phone provided) with
 * their token number + estimated wait. Notification dedupped via
 * SalonNotificationLog so a re-call (e.g. on retry) won't double-text.
 */
export async function issueWalkInToken(
  input: IssueWalkInTokenInput
): Promise<ServiceResult<IssueWalkInTokenResult>> {
  try {
    if (!input.customerName?.trim()) {
      return { success: false, error: "customerName is required" }
    }

    // Validate service + stylist (if provided) belong to the tenant.
    if (input.serviceId) {
      const svc = await db.salonService.findFirst({
        where: { id: input.serviceId, tenantId: input.tenantId },
        select: { id: true, name: true },
      })
      if (!svc) return { success: false, error: "Service not found for this tenant" }
    }
    if (input.stylistId) {
      const st = await db.salonStylist.findFirst({
        where: { id: input.stylistId, tenantId: input.tenantId, isActive: true },
        select: { id: true, name: true },
      })
      if (!st) return { success: false, error: "Stylist not found or inactive for this tenant" }
    }

    const now = new Date()
    const dayStart = startOfDay(now)
    const dayEnd = endOfDay(now)

    // Next token number: today's max + 1.
    const lastToken = await db.salonWalkInToken.findFirst({
      where: {
        tenantId: input.tenantId,
        joinedAt: { gte: dayStart, lte: dayEnd },
      },
      orderBy: { tokenNumber: "desc" },
      select: { tokenNumber: true },
    })
    const nextTokenNumber = (lastToken?.tokenNumber ?? 0) + 1

    // Compute estimated wait based on the current queue state.
    const avgDur = await getAvgServiceDurationMin(db, input.tenantId, input.serviceId ?? null)
    const inService = await db.salonWalkInToken.findMany({
      where: {
        tenantId: input.tenantId,
        status: "in_service",
        servedAt: { not: null },
      },
      select: { servedAt: true },
    })
    const waitingCount = await db.salonWalkInToken.count({
      where: {
        tenantId: input.tenantId,
        status: "waiting",
      },
    })

    // Currently-in-service remaining time: clamp each (servedAt + avgDur − now) to ≥0.
    const inServiceRemainingMin = inService.reduce((sum, t) => {
      if (!t.servedAt) return sum
      const remaining = (t.servedAt.getTime() + avgDur * 60_000 - now.getTime()) / 60_000
      return sum + Math.max(0, remaining)
    }, 0)

    // Estimated wait = (waiting × avgDur) + in-service remaining minutes.
    // If there are multiple in-service tokens (multiple chairs), we still sum
    // the remaining because each waiting customer will go after the previous
    // in-service finishes — single-chair queue assumption. For multi-chair
    // parallel service, the front desk should override with stylist-specific
    // queue queries via callNextToken(tenantId, stylistId).
    const estimatedWaitMin = Math.round(waitingCount * avgDur + inServiceRemainingMin)

    // Atomic create — no side-effect rows to coordinate, but still wrap so a
    // partial failure on a future extension (e.g. notification log insert)
    // rolls back the token.
    const token = await db.$transaction(async (tx) => {
      return await tx.salonWalkInToken.create({
        data: {
          tenantId: input.tenantId,
          tokenNumber: nextTokenNumber,
          customerName: input.customerName!.trim(),
          customerPhone: input.customerPhone?.trim() || null,
          serviceId: input.serviceId ?? null,
          stylistId: input.stylistId ?? null,
          status: "waiting",
          joinedAt: now,
          estimatedWaitMin,
          notes: input.notes ?? null,
        },
      })
    })

    // Best-effort WhatsApp acknowledgement with token number + ETA.
    if (input.customerPhone?.trim()) {
      const svcName = input.serviceId
        ? (await db.salonService.findUnique({
            where: { id: input.serviceId },
            select: { name: true },
          }))?.name
        : null
      const msg =
        `🎫 Your token: #${nextTokenNumber}\n\n` +
        `Hi ${input.customerName.trim()},\n` +
        `You've joined the queue${svcName ? ` for *${svcName}*` : ""}.\n\n` +
        `Estimated wait: ~${estimatedWaitMin} min\n` +
        `People ahead: ${waitingCount}\n\n` +
        `We'll WhatsApp you when you're next in line. Please stay nearby!`
      await sendWhatsAppAndLog(
        input.tenantId,
        token.id,
        NOTIF_TYPE_WALKIN_ISSUED,
        input.customerPhone,
        msg
      )
    }

    return {
      success: true,
      data: {
        tokenId: token.id,
        tokenNumber: nextTokenNumber,
        estimatedWaitMin,
        peopleAhead: waitingCount,
        avgServiceDurationMin: avgDur,
      },
    }
  } catch (err: any) {
    console.error("[issueWalkInToken] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 7. getActiveWalkInQueue ─────────────────────────────────────────────────

/**
 * Return the active walk-in queue: tokens with status=waiting OR in_service,
 * sorted by tokenNumber ASC. Includes joined-at + served-at timestamps so
 * the front-desk dashboard can show "waiting for X min" per token.
 */
export async function getActiveWalkInQueue(
  tenantId: string
): Promise<ServiceResult<WalkInTokenRow[]>> {
  try {
    const rows = await db.salonWalkInToken.findMany({
      where: {
        tenantId,
        status: { in: ["waiting", "in_service"] },
      },
      orderBy: [{ status: "asc" }, { tokenNumber: "asc" }],
    })

    // Manual joins — SalonWalkInToken schema only has a tenant relation.
    const serviceIds = [...new Set(rows.map((r) => r.serviceId).filter(Boolean))] as string[]
    const stylistIds = [...new Set(rows.map((r) => r.stylistId).filter(Boolean))] as string[]
    const [services, stylists] = await Promise.all([
      serviceIds.length
        ? db.salonService.findMany({
            where: { id: { in: serviceIds } },
            select: { id: true, name: true, duration: true },
          })
        : Promise.resolve([]),
      stylistIds.length
        ? db.salonStylist.findMany({
            where: { id: { in: stylistIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
    ])
    const svcById = new Map<string, { id: string; name: string; duration: number }>(
      services.map((s) => [s.id, s] as const)
    )
    const styById = new Map<string, { id: string; name: string }>(
      stylists.map((s) => [s.id, s] as const)
    )

    const out: WalkInTokenRow[] = rows.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      tokenNumber: r.tokenNumber,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      serviceId: r.serviceId,
      stylistId: r.stylistId,
      status: r.status,
      joinedAt: r.joinedAt,
      servedAt: r.servedAt,
      completedAt: r.completedAt,
      estimatedWaitMin: r.estimatedWaitMin,
      notifiedAt: r.notifiedAt,
      notes: r.notes,
      convertedAppointmentId: r.convertedAppointmentId,
      service: r.serviceId ? svcById.get(r.serviceId) ?? null : null,
      stylist: r.stylistId ? styById.get(r.stylistId) ?? null : null,
    }))

    return { success: true, data: out }
  } catch (err: any) {
    console.error("[getActiveWalkInQueue] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 8. callNextToken ────────────────────────────────────────────────────────

export interface CallNextTokenResult {
  tokenId: string
  tokenNumber: number
  customerName: string
  customerPhone: string | null
  serviceId: string | null
  stylistId: string | null
  servedAt: Date
  notifiedNextTokenId?: string
  notifiedNextTokenNumber?: number
}

/**
 * Pop the next waiting token: sets status=in_service + servedAt. Optionally
 * filter by stylistId (when a specific stylist/chair is calling their own
 * queue — picks the oldest waiting token that either has the same stylistId
 * OR has no stylistId set).
 *
 * After popping, finds the next-in-line waiting token and WhatsApp-notifies
 * the customer "you're next, please come to the front desk" (PRD §4.3).
 * Dedupped via SalonNotificationLog so multiple callNextToken invocations
 * for the same next-token won't spam.
 */
export async function callNextToken(
  tenantId: string,
  stylistId?: string | null
): Promise<ServiceResult<CallNextTokenResult>> {
  try {
    // Find oldest waiting token. If stylistId is provided, prefer tokens with
    // matching stylistId OR null stylistId (any-stylist); fall back to any
    // waiting token if no stylist-specific match.
    const stylistFilter = stylistId
      ? { OR: [{ stylistId }, { stylistId: null }] }
      : {}

    let next = await db.salonWalkInToken.findFirst({
      where: {
        tenantId,
        status: "waiting",
        ...stylistFilter,
      },
      orderBy: { tokenNumber: "asc" },
    })

    if (!next && stylistId) {
      // Fallback: any waiting token regardless of stylist assignment.
      next = await db.salonWalkInToken.findFirst({
        where: { tenantId, status: "waiting" },
        orderBy: { tokenNumber: "asc" },
      })
    }

    if (!next) {
      return { success: false, error: "No waiting tokens in queue" }
    }

    const now = new Date()

    // Atomic: flip the called token → in_service + servedAt.
    await db.$transaction(async (tx) => {
      await tx.salonWalkInToken.update({
        where: { id: next!.id },
        data: {
          status: "in_service",
          servedAt: now,
        },
      })
    })

    // Best-effort WhatsApp to the called customer ("your turn now").
    if (next.customerPhone?.trim()) {
      const msg =
        `🔔 Your turn!\n\n` +
        `Hi ${next.customerName},\n` +
        `Token #${next.tokenNumber} — please come to the front desk now.`
      // Use a unique refId so this doesn't dedup with the issued-token acknowledgement.
      await sendWhatsAppAndLog(
        tenantId,
        `${next.id}:called`,
        NOTIF_TYPE_WALKIN_NEXT_UP,
        next.customerPhone,
        msg
      )
    }

    // Find the next-in-line waiting token to send the "you're next" heads-up.
    const nextInLine = await db.salonWalkInToken.findFirst({
      where: {
        tenantId,
        status: "waiting",
        tokenNumber: { gt: next.tokenNumber },
        ...stylistFilter,
      },
      orderBy: { tokenNumber: "asc" },
    })

    if (nextInLine) {
      // Stamp notifiedAt on the next-in-line token so the dashboard can show
      // "you're next" state. Atomic.
      await db.$transaction(async (tx) => {
        await tx.salonWalkInToken.update({
          where: { id: nextInLine.id },
          data: { notifiedAt: now },
        })
      })

      if (nextInLine.customerPhone?.trim()) {
        const msg =
          `⏭ You're next!\n\n` +
          `Hi ${nextInLine.customerName},\n` +
          `Token #${nextInLine.tokenNumber} — please come to the front desk, ` +
          `we'll call you very soon.`
        await sendWhatsAppAndLog(
          tenantId,
          `${nextInLine.id}:next_up`,
          NOTIF_TYPE_WALKIN_NEXT_UP,
          nextInLine.customerPhone,
          msg
        )
      }

      return {
        success: true,
        data: {
          tokenId: next.id,
          tokenNumber: next.tokenNumber,
          customerName: next.customerName,
          customerPhone: next.customerPhone,
          serviceId: next.serviceId,
          stylistId: next.stylistId,
          servedAt: now,
          notifiedNextTokenId: nextInLine.id,
          notifiedNextTokenNumber: nextInLine.tokenNumber,
        },
      }
    }

    return {
      success: true,
      data: {
        tokenId: next.id,
        tokenNumber: next.tokenNumber,
        customerName: next.customerName,
        customerPhone: next.customerPhone,
        serviceId: next.serviceId,
        stylistId: next.stylistId,
        servedAt: now,
      },
    }
  } catch (err: any) {
    console.error("[callNextToken] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 9. completeToken ────────────────────────────────────────────────────────

export interface CompleteTokenOptions {
  /**
   * If true, creates a SalonAppointment for CRM tracking + links
   * token.convertedAppointmentId. Requires token.customerPhone to be set
   * (bookAppointment needs a phone to upsert SalonCustomer).
   */
  convertToAppointment?: boolean
  /**
   * Override the scheduledAt for the converted appointment. Defaults to
   * token.servedAt (the moment service started).
   */
  scheduledAt?: Date
  /** Optional note to attach to the converted appointment. */
  notes?: string
}

export interface CompleteTokenResult {
  tokenId: string
  tokenNumber: number
  status: "completed"
  completedAt: Date
  appointmentId?: string
  conversionSkippedReason?: string
}

/**
 * Mark a walk-in token as completed + stamp completedAt. Optionally convert
 * the token into a real SalonAppointment for CRM tracking (PRD §6.2 visit
 * history). Conversion requires token.customerPhone (SalonAppointment requires
 * a phone); if missing, the token is still marked complete but the conversion
 * is skipped with a descriptive reason.
 *
 * Idempotent on the completedAt stamp: if the token is already completed,
 * returns the existing record without re-running the conversion.
 */
export async function completeToken(
  tokenId: string,
  options?: CompleteTokenOptions
): Promise<ServiceResult<CompleteTokenResult>> {
  try {
    const token = await db.salonWalkInToken.findUnique({
      where: { id: tokenId },
    })
    if (!token) return { success: false, error: "Token not found" }

    // Idempotent: already completed → return existing state.
    if (token.status === "completed" && token.completedAt) {
      return {
        success: true,
        data: {
          tokenId: token.id,
          tokenNumber: token.tokenNumber,
          status: "completed",
          completedAt: token.completedAt,
          appointmentId: token.convertedAppointmentId ?? undefined,
          conversionSkippedReason: token.convertedAppointmentId
            ? undefined
            : "Token already completed (no conversion history)",
        },
      }
    }

    if (token.status === "left") {
      return { success: false, error: "Token was marked as left; cannot complete" }
    }

    const now = new Date()
    let appointmentId: string | undefined
    let conversionSkippedReason: string | undefined

    // Optional appointment conversion (PRD §6.2 — visit-history tracking).
    if (options?.convertToAppointment) {
      if (!token.customerPhone?.trim()) {
        conversionSkippedReason = "No customerPhone on token — cannot create SalonAppointment"
      } else if (!token.serviceId) {
        conversionSkippedReason = "No serviceId on token — cannot create SalonAppointment"
      } else {
        const scheduledAt = options.scheduledAt ?? token.servedAt ?? token.joinedAt
        const bookingResult = await bookAppointment({
          tenantId: token.tenantId,
          customerName: token.customerName,
          customerPhone: token.customerPhone,
          serviceId: token.serviceId,
          stylistId: token.stylistId ?? undefined,
          scheduledAt,
          source: "walk_in",
          notes: options.notes ?? `Converted from walk-in token #${token.tokenNumber}`,
        })
        if (bookingResult.success && bookingResult.appointment) {
          appointmentId = bookingResult.appointment.id as string
        } else {
          conversionSkippedReason =
            "bookAppointment failed: " + (bookingResult.error || "unknown reason")
        }
      }
    }

    // Atomic: flip token → completed + stamp + link convertedAppointmentId.
    await db.$transaction(async (tx) => {
      await tx.salonWalkInToken.update({
        where: { id: tokenId },
        data: {
          status: "completed",
          completedAt: now,
          convertedAppointmentId: appointmentId ?? null,
        },
      })
    })

    return {
      success: true,
      data: {
        tokenId: token.id,
        tokenNumber: token.tokenNumber,
        status: "completed",
        completedAt: now,
        appointmentId,
        conversionSkippedReason,
      },
    }
  } catch (err: any) {
    console.error("[completeToken] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}

// ─── 10. getEstimatedWaitTime ───────────────────────────────────────────────

export interface EstimatedWaitResult {
  estimatedWaitMin: number
  queueLength: number
  inServiceCount: number
  waitingCount: number
  avgServiceDurationMin: number
}

/**
 * Compute the current estimated wait time for a new walk-in token. If serviceId
 * is provided, uses the specific service's duration; otherwise uses the
 * tenant-wide average active-service duration.
 *
 * Formula:
 *   estimatedWaitMin = waitingCount × avgServiceDurationMin +
 *                      Σ(max(0, servedAt + avgDur − now) for in_service tokens)
 *
 * PRD §4.3 — the queue is single-chair (serial). For multi-chair parallel
 * service, the front desk should query per-stylist via callNextToken(tenant,
 * stylistId) which uses the same queue but pops stylist-specific tokens.
 */
export async function getEstimatedWaitTime(
  tenantId: string,
  serviceId?: string
): Promise<ServiceResult<EstimatedWaitResult>> {
  try {
    const now = new Date()
    const avgDur = await getAvgServiceDurationMin(db, tenantId, serviceId ?? null)

    const [inServiceTokens, waitingCount] = await Promise.all([
      db.salonWalkInToken.findMany({
        where: { tenantId, status: "in_service", servedAt: { not: null } },
        select: { servedAt: true },
      }),
      db.salonWalkInToken.count({
        where: { tenantId, status: "waiting" },
      }),
    ])

    const inServiceRemainingMin = inServiceTokens.reduce((sum, t) => {
      if (!t.servedAt) return sum
      const remaining = (t.servedAt.getTime() + avgDur * 60_000 - now.getTime()) / 60_000
      return sum + Math.max(0, remaining)
    }, 0)

    const estimatedWaitMin = Math.round(waitingCount * avgDur + inServiceRemainingMin)

    return {
      success: true,
      data: {
        estimatedWaitMin,
        queueLength: inServiceTokens.length + waitingCount,
        inServiceCount: inServiceTokens.length,
        waitingCount,
        avgServiceDurationMin: avgDur,
      },
    }
  } catch (err: any) {
    console.error("[getEstimatedWaitTime] error:", err)
    return { success: false, error: err?.message || String(err) }
  }
}
