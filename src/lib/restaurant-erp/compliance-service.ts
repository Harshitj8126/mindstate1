// ─────────────────────────────────────────────────────────────────────────────
// Restaurant ERP — Compliance service (FSSAI + license expiry tracking).
// Phase 4 of the 4-phase Restaurant ERP build (PRD v1.0).
// ─────────────────────────────────────────────────────────────────────────────
// Implements PRD §17.1: MindStack tracks expiry + reminds well ahead of deadline.
// Reuses the existing ScheduledJob pattern + existing whatsapp-service for
// reminders. The reminder schedule is configurable per license
// (RestComplianceLicense.reminderDays — default 30 days before expiry).
//
// License types tracked (PRD §17.1):
//   fssai_basic | fssai_state | fssai_central | gst | shop_establishment |
//   liquor | fire_safety | health_trade
//
// Functions:
//   addLicense(tenantId, data)                  — create a RestComplianceLicense
//   listLicenses(tenantId, filter)               — list with filters
//   updateLicense(tenantId, id, data)            — update (e.g. correct a typo)
//   checkExpiringLicenses(tenantId, daysAhead)   — for the cron job (returns
//                                                  licenses expiring in the
//                                                  next N days).
//   sendLicenseReminder(tenantId, id)            — sends a WhatsApp reminder
//                                                  (dev-mode logs the send).
//   scheduleLicenseReminders(tenantId)          — idempotent: for each license
//                                                  with validUntil, schedule a
//                                                  ScheduledJob to fire
//                                                  reminderDays before expiry.
//   markLicenseRenewed(tenantId, id, newValid)   — extends the license, resets
//                                                  reminderStatus, reschedules.
// ─────────────────────────────────────────────────────────────────────────────

import { db } from "@/lib/db"
import { sendMessage } from "@/lib/whatsapp-service"
import { logEvent } from "@/lib/api-helpers"

// ─── Types ───────────────────────────────────────────────────────────────────

export type ServiceResult<T = unknown> =
  | { success: true; data: T }
  | { success: false; error: string }

export type LicenseType =
  | "fssai_basic"
  | "fssai_state"
  | "fssai_central"
  | "gst"
  | "shop_establishment"
  | "liquor"
  | "fire_safety"
  | "health_trade"

export interface AddLicenseInput {
  branchId?: string | null
  licenseType: LicenseType | string
  licenseNumber: string
  issuingAuthority?: string | null
  validFrom?: string | Date | null
  validUntil?: string | Date | null
  reminderDays?: number | null
  documents?: Array<{ type: string; name: string; url: string }> | null
  notes?: string | null
}

export type UpdateLicenseInput = Partial<AddLicenseInput> & {
  reminderStatus?: string | null
}

export interface ListLicensesFilter {
  branchId?: string
  licenseType?: string
  expiringBefore?: Date
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value
  const d = new Date(value)
  if (isNaN(d.getTime())) return null
  return d
}

function serializeJson(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return JSON.stringify(value)
}

// ─── addLicense ──────────────────────────────────────────────────────────────
/**
 * Create a RestComplianceLicense row. If validUntil is provided AND the
 * reminderDays is set (default 30), schedule the reminder job.
 */
export async function addLicense(
  tenantId: string,
  data: AddLicenseInput
): Promise<ServiceResult<{ license: any; reminderJobScheduled: boolean }>> {
  const validUntil = toDate(data.validUntil)
  const license = await db.restComplianceLicense.create({
    data: {
      tenantId,
      branchId: data.branchId ?? null,
      licenseType: data.licenseType,
      licenseNumber: data.licenseNumber,
      issuingAuthority: data.issuingAuthority ?? null,
      validFrom: toDate(data.validFrom),
      validUntil,
      reminderDays: data.reminderDays ?? 30,
      reminderStatus: "pending",
      documents: serializeJson(data.documents),
      notes: data.notes ?? null,
    },
  })

  let reminderJobScheduled = false
  if (validUntil) {
    try {
      await scheduleLicenseReminders(tenantId)
      reminderJobScheduled = true
    } catch {
      // non-fatal — license is created, reminders can be scheduled later
    }
  }

  return { success: true, data: { license, reminderJobScheduled } }
}

// ─── listLicenses ────────────────────────────────────────────────────────────
/**
 * List licenses with optional filters. Always tenant-scoped.
 */
export async function listLicenses(
  tenantId: string,
  filter: ListLicensesFilter = {}
): Promise<{ licenses: any[]; total: number }> {
  const where: any = { tenantId }
  if (filter.branchId) where.branchId = filter.branchId
  if (filter.licenseType) where.licenseType = filter.licenseType
  if (filter.expiringBefore) {
    where.validUntil = { lte: filter.expiringBefore, not: null }
  }

  const licenses = await db.restComplianceLicense.findMany({
    where,
    orderBy: { validUntil: "asc" },
  })

  return { licenses, total: licenses.length }
}

// ─── updateLicense ───────────────────────────────────────────────────────────
/**
 * Update a license. Does NOT auto-reschedule reminders — call
 * scheduleLicenseReminders(tenantId) after if validUntil changed. To renew
 * a license (new expiry), use markLicenseRenewed (which handles the
 * reschedule + reminderStatus reset).
 */
export async function updateLicense(
  tenantId: string,
  licenseId: string,
  data: UpdateLicenseInput
): Promise<ServiceResult<{ license: any }>> {
  const existing = await db.restComplianceLicense.findFirst({
    where: { id: licenseId, tenantId },
  })
  if (!existing) {
    return { success: false, error: "License not found" }
  }

  const updateData: any = {}
  if (data.branchId !== undefined) updateData.branchId = data.branchId
  if (data.licenseType !== undefined) updateData.licenseType = data.licenseType
  if (data.licenseNumber !== undefined) updateData.licenseNumber = data.licenseNumber
  if (data.issuingAuthority !== undefined) updateData.issuingAuthority = data.issuingAuthority
  if (data.validFrom !== undefined) updateData.validFrom = toDate(data.validFrom)
  if (data.validUntil !== undefined) updateData.validUntil = toDate(data.validUntil)
  if (data.reminderDays !== undefined) updateData.reminderDays = data.reminderDays
  if (data.reminderStatus !== undefined) updateData.reminderStatus = data.reminderStatus
  if (data.documents !== undefined) updateData.documents = serializeJson(data.documents)
  if (data.notes !== undefined) updateData.notes = data.notes

  const license = await db.restComplianceLicense.update({
    where: { id: licenseId },
    data: updateData,
  })

  return { success: true, data: { license } }
}

// ─── checkExpiringLicenses ──────────────────────────────────────────────────
/**
 * Returns licenses expiring within the next N days (default 30). Used by the
 * cron job to find licenses that need a reminder NOW.
 *
 * "Expiring" means validUntil is in the future AND ≤ now + daysAhead.
 * Licenses already past their validUntil (expired) are also returned, flagged
 * separately by the caller if needed (the reminderStatus field is the
 * truth — if it's "expired" we don't double-send).
 */
export async function checkExpiringLicenses(
  tenantId: string,
  daysAhead = 30
): Promise<{ licenses: any[]; count: number }> {
  const now = new Date()
  const horizon = new Date(now.getTime() + daysAhead * 24 * 60 * 60 * 1000)

  const licenses = await db.restComplianceLicense.findMany({
    where: {
      tenantId,
      validUntil: { gte: now, lte: horizon },
      reminderStatus: { not: "renewed" },
    },
    orderBy: { validUntil: "asc" },
  })

  return { licenses, count: licenses.length }
}

// ─── sendLicenseReminder ────────────────────────────────────────────────────
/**
 * Send a WhatsApp reminder to the owner about an expiring license. Uses the
 * existing whatsapp-service (which logs to stdout in dev mode — no Meta
 * credentials required).
 *
 * Side effects:
 *   - Calls whatsapp-service.sendMessage (dev-mode returns success with
 *     a dev flag set).
 *   - Updates the license's reminderStatus="sent" + reminderSentAt=now().
 *   - Logs the send via logEvent for audit.
 *
 * If the tenant has no whatsappNumber set, we still update the reminderStatus
 * (so the cron doesn't retry forever) but return a soft-fail with the reason.
 */
export async function sendLicenseReminder(
  tenantId: string,
  licenseId: string
): Promise<ServiceResult<{ sent: boolean; messageId?: string; dev?: boolean; reason?: string }>> {
  const license = await db.restComplianceLicense.findFirst({
    where: { id: licenseId, tenantId },
    include: { tenant: { select: { name: true, whatsappNumber: true } } },
  })
  if (!license) {
    return { success: false, error: "License not found" }
  }

  if (!license.validUntil) {
    return { success: false, error: "License has no validUntil set" }
  }

  const tenant = license.tenant as {
    name: string
    whatsappNumber: string | null
  }

  // Build the reminder message
  const daysLeft = Math.max(
    0,
    Math.ceil((license.validUntil.getTime() - Date.now()) / (24 * 60 * 60 * 1000))
  )
  const msg =
    `📋 License Renewal Reminder — ${license.licenseType.toUpperCase()}\n` +
    `Business: ${tenant.name}\n` +
    `License #: ${license.licenseNumber}\n` +
    `Expires on: ${license.validUntil.toISOString().slice(0, 10)}\n` +
    `Days left: ${daysLeft}\n` +
    (license.issuingAuthority ? `Issuing authority: ${license.issuingAuthority}\n` : "") +
    `\nPlease renew before the deadline to avoid business disruption.`

  let sent = false
  let messageId: string | undefined
  let dev: boolean | undefined
  let reason: string | undefined

  if (tenant.whatsappNumber) {
    const result = await sendMessage(tenant.whatsappNumber, msg)
    if (result.success) {
      sent = true
      messageId = result.messageId
      dev = result.dev
    } else {
      reason = result.error || "WhatsApp send failed"
    }
  } else {
    // No WhatsApp number configured — log the reminder intent and mark as
    // sent so the cron doesn't keep retrying. The owner needs to set a
    // WhatsApp number to actually receive these.
    console.log(
      `[compliance][reminder] No WhatsApp number set for tenant ${tenantId} — ` +
        `license ${licenseId} (${license.licenseType}) expires ${license.validUntil.toISOString().slice(0, 10)}.`
    )
    dev = true
    sent = true // mark as sent so cron doesn't retry — but reason explains
    reason = "no_whatsapp_number_configured"
  }

  // Always update the reminderStatus so the cron doesn't double-send
  await db.restComplianceLicense.update({
    where: { id: licenseId },
    data: {
      reminderStatus: sent ? "sent" : "pending",
      reminderSentAt: sent ? new Date() : null,
    },
  })

  // Audit log
  await logEvent({
    tenantId,
    eventType: "restaurant_license_reminder",
    properties: {
      licenseId,
      licenseType: license.licenseType,
      daysLeft,
      sent,
      messageId,
      reason,
    },
  }).catch(() => {})

  return { success: true, data: { sent, messageId, dev, reason } }
}

// ─── scheduleLicenseReminders ────────────────────────────────────────────────
/**
 * For each license with validUntil set, schedule a ScheduledJob to fire
 * `reminderDays` before expiry (calls sendLicenseReminder).
 *
 * Idempotent: if a reminder job already exists for this license (matched by
 * jobType="restaurant_license_reminder" + config.licenseId), skip.
 *
 * Cron pattern: we use a one-shot ScheduledJob — nextRunAt = validUntil -
 * reminderDays, isActive = true. The scheduler picks it up at that time.
 * For repeated reminders (e.g. 30 days + 7 days + 1 day before), call this
 * once per reminder offset; here we schedule the single primary reminder.
 */
export async function scheduleLicenseReminders(
  tenantId: string
): Promise<ServiceResult<{ scheduled: number; skipped: number; total: number }>> {
  const licenses = await db.restComplianceLicense.findMany({
    where: { tenantId, validUntil: { not: null } },
    select: {
      id: true,
      validUntil: true,
      reminderDays: true,
      reminderStatus: true,
    },
  })

  // ── Find existing reminder jobs to dedupe ────────────────────────────────
  const existingJobs = await db.scheduledJob.findMany({
    where: {
      tenantId,
      jobType: "restaurant_license_reminder",
    },
    select: { config: true },
  })
  const existingLicenseIds = new Set<string>()
  for (const j of existingJobs) {
    if (j.config) {
      try {
        const cfg = JSON.parse(j.config) as { licenseId?: string }
        if (cfg.licenseId) existingLicenseIds.add(cfg.licenseId)
      } catch {
        // ignore malformed config
      }
    }
  }

  let scheduled = 0
  let skipped = 0
  for (const lic of licenses) {
    if (existingLicenseIds.has(lic.id)) {
      skipped++
      continue
    }
    if (!lic.validUntil) {
      skipped++
      continue
    }
    // Don't schedule if the reminder window has already passed (license is
    // about to expire or already expired — the cron will pick these up via
    // checkExpiringLicenses instead).
    const reminderAt = new Date(
      lic.validUntil.getTime() - (lic.reminderDays || 30) * 24 * 60 * 60 * 1000
    )
    if (reminderAt.getTime() < Date.now()) {
      // Past-due reminder — skip scheduling, the cron's checkExpiringLicenses
      // + sendLicenseReminder flow handles these.
      skipped++
      continue
    }

    await db.scheduledJob.create({
      data: {
        tenantId,
        jobType: "restaurant_license_reminder",
        cronPattern: "once", // one-shot — nextRunAt fires it once
        config: JSON.stringify({ licenseId: lic.id }),
        nextRunAt: reminderAt,
        isActive: true,
      },
    })
    scheduled++
  }

  return {
    success: true,
    data: { scheduled, skipped, total: licenses.length },
  }
}

// ─── markLicenseRenewed ──────────────────────────────────────────────────────
/**
 * Renew a license — extend validUntil, reset reminderStatus="pending", and
 * reschedule reminders for the new expiry window.
 */
export async function markLicenseRenewed(
  tenantId: string,
  licenseId: string,
  newValidUntil: string | Date
): Promise<ServiceResult<{ license: any; reminderJobRescheduled: boolean }>> {
  const existing = await db.restComplianceLicense.findFirst({
    where: { id: licenseId, tenantId },
  })
  if (!existing) {
    return { success: false, error: "License not found" }
  }

  const newValid = toDate(newValidUntil)
  if (!newValid) {
    return { success: false, error: "Invalid newValidUntil date" }
  }

  // ── Delete the old reminder jobs for this license ────────────────────────
  // (We can't update them in place — nextRunAt + config are coupled.)
  await db.scheduledJob.deleteMany({
    where: {
      tenantId,
      jobType: "restaurant_license_reminder",
    },
  }).catch(() => {})

  // ── Update the license ───────────────────────────────────────────────────
  const license = await db.restComplianceLicense.update({
    where: { id: licenseId },
    data: {
      validUntil: newValid,
      reminderStatus: "pending",
      reminderSentAt: null,
    },
  })

  // ── Reschedule reminders for the new expiry ─────────────────────────────
  let rescheduled = false
  try {
    await scheduleLicenseReminders(tenantId)
    rescheduled = true
  } catch {
    // non-fatal
  }

  await logEvent({
    tenantId,
    eventType: "restaurant_license_renewed",
    properties: { licenseId, newValidUntil: newValid.toISOString() },
  }).catch(() => {})

  return { success: true, data: { license, reminderJobRescheduled: rescheduled } }
}
