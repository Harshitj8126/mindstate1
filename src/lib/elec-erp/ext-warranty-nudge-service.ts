// ext-warranty-nudge-service.ts — Auto WhatsApp nudge for extended warranty.
//
// Electronics ERP Phase 2.
//
// For every ElecSale whose manufacturer warranty ends in the next N days,
// who hasn't purchased an extended warranty, and who hasn't yet been nudged,
// schedule a WhatsApp nudge: "your {product} warranty expires on {date}.
// Extend 2 years for ₹{price} — covers {coverage}. Reply YES to extend."
//
// When the customer replies YES / हां, we create a lead for owner follow-up.
// processNudgeResponses is a best-effort inbound-matcher that scans recent
// inbound WhatsApp messages + matches them to nudges via customer phone.

import { db } from "../db"
import { sendMessage } from "../whatsapp-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface NudgeScheduleResult {
  scheduled: number
  skippedAlreadyNudged: number
  skippedHasExtendedWarranty: number
  errors: string[]
}

export interface NudgeSendResult {
  nudgeId: string
  sendStatus: string
  sendError: string | null
  sentAt: Date | null
}

export interface NudgeResponseProcessResult {
  matched: number
  accepted: number
  declined: number
  errors: string[]
}

export interface NudgeStatsResult {
  totalScheduled: number
  totalSent: number
  totalDelivered: number
  totalResponded: number
  totalAccepted: number
  totalDeclined: number
  totalConverted: number // extended warranty actually purchased
  responseRate: number
  acceptedRate: number // accepted / responded
  conversionRate: number // converted / sent
  revenueGenerated: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_DAYS_BEFORE_EXPIRY = 30
const DEFAULT_OFFER_MONTHS = 24
const DEFAULT_OFFER_PRICE_PCT = 0.05 // 5% of sale price

const YES_PATTERNS = ["yes", "haan", "हां", "हाँ", "ok", "okay", "please extend", "extend"]
const NO_PATTERNS = ["no", "nahi", "नहीं", "nahin", "cancel", "skip"]

// ─── scheduleNudges ───────────────────────────────────────────────────────────

export async function scheduleNudges(
  tenantId: string,
  daysBeforeExpiry: number = DEFAULT_DAYS_BEFORE_EXPIRY,
): Promise<NudgeScheduleResult> {
  if (daysBeforeExpiry < 1) daysBeforeExpiry = DEFAULT_DAYS_BEFORE_EXPIRY

  const from = new Date()
  const to = new Date(from.getTime() + daysBeforeExpiry * 24 * 60 * 60 * 1000)

  // Sales whose manufacturer warranty ends within the window + no extended
  // warranty purchased + not already nudged (no ElecExtWarrantyNudge row).
  const sales = await db.elecSale.findMany({
    where: {
      tenantId,
      status: "sold",
      warrantyEndDate: { gte: from, lte: to },
      extendedWarrantyPurchased: false,
    },
    select: {
      id: true, customerPhone: true, customerName: true,
      salePrice: true, warrantyEndDate: true, productId: true,
      product: { select: { id: true, name: true, brand: true, extendedWarrantyOptionJson: true } },
    },
  })

  const existingNudges = await db.elecExtWarrantyNudge.findMany({
    where: { tenantId, saleId: { in: sales.map((s) => s.id) } },
    select: { saleId: true },
  })
  const alreadyNudged = new Set(existingNudges.map((n) => n.saleId))

  let scheduled = 0
  let skippedAlreadyNudged = 0
  let skippedHasExtendedWarranty = 0
  const errors: string[] = []

  for (const sale of sales) {
    if (alreadyNudged.has(sale.id)) {
      skippedAlreadyNudged++
      continue
    }
    if (!sale.customerPhone) {
      errors.push(`Sale ${sale.id} skipped: missing customerPhone`)
      continue
    }

    // Compute the offer: prefer the product's extendedWarrantyOptionJson if
    // present; otherwise default 24 months at 5% of sale price.
    const option = sale.product.extendedWarrantyOptionJson
      ? safeParse(sale.product.extendedWarrantyOptionJson, null)
      : null
    const offerProvider = option?.provider ?? sale.product.brand ?? "store"
    const offerMonths = option?.months ?? DEFAULT_OFFER_MONTHS
    const offerPrice = option?.price != null
      ? Number(option.price)
      : Math.round((sale.salePrice ?? 0) * DEFAULT_OFFER_PRICE_PCT)
    const offerCoverage = option?.coverage
      ?? `Comprehensive cover for ${offerMonths} months (parts + labour, accidental damage excluded).`

    const productName = `${sale.product.brand} ${sale.product.name}`.trim()
    const daysLeft = Math.ceil((sale.warrantyEndDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000))

    try {
      await db.elecExtWarrantyNudge.create({
        data: {
          tenantId,
          saleId: sale.id,
          customerPhone: sale.customerPhone,
          customerName: sale.customerName,
          productName,
          warrantyEndDate: sale.warrantyEndDate,
          daysBeforeExpiry: daysLeft,
          offerProvider,
          offerMonths,
          offerPrice,
          offerCoverage,
          scheduledAt: new Date(),
          sendStatus: "scheduled",
        },
      })
      scheduled++
    } catch (err: any) {
      errors.push(`Sale ${sale.id} failed: ${err?.message || err}`)
    }
  }

  return { scheduled, skippedAlreadyNudged, skippedHasExtendedWarranty, errors }
}

// ─── sendNudge ────────────────────────────────────────────────────────────────

export async function sendNudge(
  tenantId: string,
  nudgeId: string,
): Promise<NudgeSendResult> {
  const nudge = await db.elecExtWarrantyNudge.findFirst({
    where: { id: nudgeId, tenantId },
  })
  if (!nudge) throw new Error(`Nudge ${nudgeId} not found`)
  if (nudge.sendStatus === "sent") {
    return { nudgeId, sendStatus: "sent", sendError: null, sentAt: nudge.sentAt }
  }

  const fmtDate = (d: Date) =>
    d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })

  const message = nudge.messageTemplate ||
    buildDefaultMessage(
      nudge.customerName,
      nudge.productName,
      fmtDate(nudge.warrantyEndDate),
      nudge.offerMonths,
      nudge.offerPrice,
      nudge.offerCoverage ?? "",
    )

  try {
    const result = await sendMessage(nudge.customerPhone, message)
    if (!result?.success) {
      await db.elecExtWarrantyNudge.update({
        where: { id: nudgeId },
        data: {
          sendStatus: "failed",
          sendError: result?.error || "send failed",
        },
      })
      return { nudgeId, sendStatus: "failed", sendError: result?.error || "send failed", sentAt: null }
    }

    const updated = await db.elecExtWarrantyNudge.update({
      where: { id: nudgeId },
      data: {
        sendStatus: "sent",
        sentAt: new Date(),
        sendError: null,
        assetPromotionSendId: result.messageId ?? null,
      },
    })

    return { nudgeId, sendStatus: "sent", sendError: null, sentAt: updated.sentAt }
  } catch (err: any) {
    await db.elecExtWarrantyNudge.update({
      where: { id: nudgeId },
      data: { sendStatus: "failed", sendError: err?.message || String(err) },
    })
    return { nudgeId, sendStatus: "failed", sendError: err?.message || String(err), sentAt: null }
  }
}

function buildDefaultMessage(
  customerName: string,
  productName: string,
  warrantyEnd: string,
  months: number,
  price: number,
  coverage: string,
): string {
  const name = customerName ? ` ${customerName}` : ""
  const cov = coverage ? `\n\nCovers: ${coverage}` : ""
  return `Hi${name}, your ${productName} warranty expires on ${warrantyEnd}. Extend ${months} months for ₹${Math.round(price)} — peace of mind for two more years.${cov}\n\nReply YES to extend.`
}

// ─── processNudgeResponses ────────────────────────────────────────────────────

export async function processNudgeResponses(
  tenantId: string,
): Promise<NudgeResponseProcessResult> {
  // Find all nudges that have been sent but not yet responded to.
  const pending = await db.elecExtWarrantyNudge.findMany({
    where: {
      tenantId,
      sendStatus: "sent",
      customerResponded: false,
      sentAt: { not: null },
    },
    select: { id: true, customerPhone: true, sentAt: true },
  })

  if (pending.length === 0) {
    return { matched: 0, accepted: 0, declined: 0, errors: [] }
  }

  // Best-effort: scan Message rows (role=user, senderType=customer) created
  // after the nudge was sent + match by the conversation's contact phone.
  const phones = Array.from(new Set(pending.map((n) => n.customerPhone)))
  const inboundByPhone = await collectInboundByPhone(tenantId, phones, pending.map((n) => n.sentAt!))

  let matched = 0
  let accepted = 0
  let declined = 0
  const errors: string[] = []

  for (const nudge of pending) {
    const inbounds = inboundByPhone.get(nudge.customerPhone) ?? []
    // Only consider inbound messages sent AFTER this nudge was sent.
    const after = inbounds.filter((m) => m.createdAt.getTime() >= nudge.sentAt!.getTime())
    if (after.length === 0) continue

    const latest = after.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    const body = (latest.content || "").toLowerCase().trim()
    matched++

    const isYes = YES_PATTERNS.some((p) => body.includes(p))
    const isNo = !isYes && NO_PATTERNS.some((p) => body.includes(p))

    if (isYes) {
      accepted++
      await db.elecExtWarrantyNudge.update({
        where: { id: nudge.id },
        data: {
          customerResponded: true,
          customerAccepted: true,
          customerResponseAt: new Date(),
        },
      })
      // Create a CrmLead for owner follow-up. We use a loose schema: store
      // the lead via the existing Conversation/CrmLead tables — but since the
      // ElecLead table doesn't exist, we log to AnalyticsEvent as a record.
      // The owner dashboard picks this up.
      await logOwnerFollowUp(tenantId, "ext_warranty_accept", {
        nudgeId: nudge.id,
        customerPhone: nudge.customerPhone,
        acceptedAt: new Date().toISOString(),
      })
    } else if (isNo) {
      declined++
      await db.elecExtWarrantyNudge.update({
        where: { id: nudge.id },
        data: {
          customerResponded: true,
          customerAccepted: false,
          customerResponseAt: new Date(),
        },
      })
    }
  }

  return { matched, accepted, declined, errors }
}

// ─── bulkSendDueNudges ─────────────────────────────────────────────────────────

export async function bulkSendDueNudges(
  tenantId: string,
): Promise<{ sent: number; failed: number; total: number }> {
  const due = await db.elecExtWarrantyNudge.findMany({
    where: {
      tenantId,
      sendStatus: "scheduled",
      scheduledAt: { lte: new Date() },
    },
    select: { id: true },
  })

  let sent = 0
  let failed = 0
  for (const n of due) {
    const res = await sendNudge(tenantId, n.id)
    if (res.sendStatus === "sent") sent++
    else failed++
  }
  return { sent, failed, total: due.length }
}

// ─── getNudgeStats ────────────────────────────────────────────────────────────

export async function getNudgeStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<NudgeStatsResult> {
  const where: any = {
    tenantId,
    scheduledAt: { gte: dateRange.from, lte: dateRange.to },
  }
  const all = await db.elecExtWarrantyNudge.findMany({
    where,
    select: {
      sendStatus: true, customerResponded: true, customerAccepted: true,
      offerPrice: true, saleId: true,
    },
  })

  const totalScheduled = all.length
  const totalSent = all.filter((n) => n.sendStatus === "sent").length
  // "Delivered" is best-effort: status=sent counts as delivered for now.
  // Phase 3 will wire WhatsApp delivery receipts → assetPromotionSendId.
  const totalDelivered = totalSent
  const totalResponded = all.filter((n) => n.customerResponded).length
  const totalAccepted = all.filter((n) => n.customerResponded && n.customerAccepted).length
  const totalDeclined = all.filter((n) => n.customerResponded && !n.customerAccepted).length

  // Conversion = number of sales that purchased extended warranty after
  // receiving a nudge. We need to look at the linked sale's
  // extendedWarrantyPurchased flag.
  const acceptedNudges = all.filter((n) => n.customerResponded && n.customerAccepted)
  const saleIds = acceptedNudges.map((n) => n.saleId).filter(Boolean) as string[]
  let totalConverted = 0
  let revenueGenerated = 0
  if (saleIds.length > 0) {
    const sales = await db.elecSale.findMany({
      where: { id: { in: saleIds }, tenantId },
      select: { id: true, extendedWarrantyPurchased: true, extendedWarrantyPrice: true },
    })
    for (const s of sales) {
      if (s.extendedWarrantyPurchased) {
        totalConverted++
        revenueGenerated += s.extendedWarrantyPrice ?? 0
      }
    }
  }

  return {
    totalScheduled,
    totalSent,
    totalDelivered,
    totalResponded,
    totalAccepted,
    totalDeclined,
    totalConverted,
    responseRate: totalSent ? Math.round((totalResponded / totalSent) * 1000) / 10 : 0,
    acceptedRate: totalResponded ? Math.round((totalAccepted / totalResponded) * 1000) / 10 : 0,
    conversionRate: totalSent ? Math.round((totalConverted / totalSent) * 1000) / 10 : 0,
    revenueGenerated: Math.round(revenueGenerated),
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function collectInboundByPhone(
  tenantId: string,
  phones: string[],
  sinceList: Date[],
): Promise<Map<string, Array<{ content: string; createdAt: Date }>>> {
  const out = new Map<string, Array<{ content: string; createdAt: Date }>>()
  if (phones.length === 0) return out

  // Earliest "sentAt" across nudges — we only need inbound messages after it.
  const earliest = new Date(Math.min(...sinceList.map((d) => d.getTime())))
  // Look-back 7 days max from now to keep the query bounded.
  const lookbackFrom = new Date(Math.max(earliest.getTime(), Date.now() - 7 * 24 * 60 * 60 * 1000))

  // Inbound WhatsApp messages land on the Conversation + Message tables.
  // Conversation.customerIdentifierHash = SHA-256(customerPhone). We match
  // per phone, then pull its recent customer-role messages.
  for (const phone of phones) {
    try {
      const hash = sha256(phone)
      const conv = await db.conversation.findFirst({
        where: { tenantId, customerIdentifierHash: hash, channel: { in: ["whatsapp", "whatsapp_qr"] } },
        select: { id: true },
      })
      if (!conv) continue
      const msgs = await db.message.findMany({
        where: {
          conversationId: conv.id,
          role: "user",
          senderType: "customer",
          createdAt: { gte: lookbackFrom },
        },
        select: { content: true, createdAt: true },
        take: 50,
        orderBy: { createdAt: "desc" },
      })
      out.set(phone, msgs)
    } catch {
      // Best-effort — skip phones with no conversation record.
    }
  }
  return out
}

async function logOwnerFollowUp(
  tenantId: string,
  eventType: string,
  properties: Record<string, any>,
): Promise<void> {
  try {
    await db.analyticsEvent.create({
      data: {
        tenantId,
        eventType,
        properties: JSON.stringify(properties),
      },
    })
  } catch (err: any) {
    console.error("[ext-warranty-nudge] logOwnerFollowUp failed:", err?.message)
  }
}

function sha256(input: string): string {
  // Defer to Node's built-in crypto. Keep this module side-effect-free.
  // (We require here so the import only runs when this function is called.)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const crypto = require("crypto") as typeof import("crypto")
  return crypto.createHash("sha256").update(input).digest("hex")
}

function safeParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}
