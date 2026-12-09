// amc-renewal-nudge-service.ts — Auto WhatsApp nudge for AMC renewal.
//
// Electronics ERP Phase 2.
//
// For every active ElecAmcContract whose contractEndDate is in the next N
// days + has no renewal nudge sent yet, schedule a WhatsApp nudge:
// "Hi {name}, your AMC for {product} expires on {date}. Renew for ₹{price}
// — covers {coverage}. Reply YES to renew."
//
// processRenewalResponses is best-effort: scans recent inbound WhatsApp
// messages for "YES / हां" → creates a pending renewal (owner confirms in
// dashboard). "NO" → marks responded + declined.

import { db } from "../db"
import { sendMessage } from "../whatsapp-service"

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RenewalScheduleResult {
  scheduled: number
  skippedAlreadyNudged: number
  skippedInactive: number
  errors: string[]
}

export interface RenewalSendResult {
  nudgeId: string
  sendStatus: string
  sendError: string | null
  sentAt: Date | null
}

export interface RenewalResponseProcessResult {
  matched: number
  accepted: number
  declined: number
  errors: string[]
}

export interface RenewalStatsResult {
  totalScheduled: number
  totalSent: number
  totalDelivered: number
  totalResponded: number
  totalAccepted: number
  totalDeclined: number
  totalRenewed: number // accepted → new AMC contract created
  responseRate: number
  acceptedRate: number
  conversionRate: number // renewed / sent
  revenueGenerated: number
}

// ─── Constants ────────────────────────────────────────────────────────────────

const DEFAULT_DAYS_BEFORE_EXPIRY = 30
const DEFAULT_PRICE_INCREASE_PCT = 0.10 // 10% increase vs old price
const DEFAULT_NEW_MONTHS = 12

const YES_PATTERNS = ["yes", "haan", "हां", "हाँ", "ok", "okay", "renew", "please renew"]
const NO_PATTERNS = ["no", "nahi", "नहीं", "nahin", "cancel", "skip"]

// ─── scheduleRenewalNudges ────────────────────────────────────────────────────

export async function scheduleRenewalNudges(
  tenantId: string,
  daysBeforeExpiry: number = DEFAULT_DAYS_BEFORE_EXPIRY,
): Promise<RenewalScheduleResult> {
  if (daysBeforeExpiry < 1) daysBeforeExpiry = DEFAULT_DAYS_BEFORE_EXPIRY

  const from = new Date()
  const to = new Date(from.getTime() + daysBeforeExpiry * 24 * 60 * 60 * 1000)

  // Active contracts ending within the window.
  const contracts = await db.elecAmcContract.findMany({
    where: {
      tenantId,
      status: "active",
      contractEndDate: { gte: from, lte: to },
      renewalNudgeSentAt: null,
    },
    select: {
      id: true, customerPhone: true, customerName: true,
      contractEndDate: true, contractPrice: true, contractMonths: true,
      contractType: true, partsCovered: true, labourCovered: true,
      gasChargingCovered: true, productId: true,
    },
  })

  // Skip contracts that already have a pending/sent nudge.
  const existing = await db.elecAmcRenewalNudge.findMany({
    where: { tenantId, amcContractId: { in: contracts.map((c) => c.id) } },
    select: { amcContractId: true },
  })
  const alreadyNudged = new Set(existing.map((n) => n.amcContractId))

  let scheduled = 0
  let skippedAlreadyNudged = 0
  let skippedInactive = 0
  const errors: string[] = []

  for (const contract of contracts) {
    if (alreadyNudged.has(contract.id)) {
      skippedAlreadyNudged++
      continue
    }
    if (!contract.customerPhone) {
      errors.push(`Contract ${contract.id} skipped: missing customerPhone`)
      continue
    }

    const newPrice = Math.round(
      (contract.contractPrice ?? 0) * (1 + DEFAULT_PRICE_INCREASE_PCT),
    )
    const newMonths = contract.contractMonths ?? DEFAULT_NEW_MONTHS
    const coverage = buildCoverageText(contract)
    const productName = await getProductName(tenantId, contract.productId)

    try {
      await db.elecAmcRenewalNudge.create({
        data: {
          tenantId,
          amcContractId: contract.id,
          customerPhone: contract.customerPhone,
          customerName: contract.customerName,
          contractEndDate: contract.contractEndDate,
          daysBeforeExpiry: Math.ceil((contract.contractEndDate.getTime() - Date.now()) / (24 * 60 * 60 * 1000)),
          newContractPrice: newPrice,
          newContractMonths: newMonths,
          newCoverage: coverage,
          scheduledAt: new Date(),
          sendStatus: "scheduled",
        },
      })

      // Stamp the contract so scheduleRenewalNudges doesn't re-schedule it.
      await db.elecAmcContract.update({
        where: { id: contract.id },
        data: { renewalNudgeSentAt: new Date() },
      })

      scheduled++
    } catch (err: any) {
      errors.push(`Contract ${contract.id} failed: ${err?.message || err}`)
    }
  }

  return { scheduled, skippedAlreadyNudged, skippedInactive, errors }
}

// ─── sendRenewalNudge ──────────────────────────────────────────────────────────

export async function sendRenewalNudge(
  tenantId: string,
  nudgeId: string,
): Promise<RenewalSendResult> {
  const nudge = await db.elecAmcRenewalNudge.findFirst({
    where: { id: nudgeId, tenantId },
  })
  if (!nudge) throw new Error(`Renewal nudge ${nudgeId} not found`)
  if (nudge.sendStatus === "sent") {
    return { nudgeId, sendStatus: "sent", sendError: null, sentAt: nudge.sentAt }
  }

  const fmtDate = (d: Date) =>
    d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })

  const message = buildDefaultMessage(
    nudge.customerName,
    nudge.contractEndDate ? fmtDate(nudge.contractEndDate) : "soon",
    nudge.newContractPrice,
    nudge.newContractMonths,
    nudge.newCoverage ?? "",
  )

  try {
    const result = await sendMessage(nudge.customerPhone, message)
    if (!result?.success) {
      await db.elecAmcRenewalNudge.update({
        where: { id: nudgeId },
        data: { sendStatus: "failed", sendError: result?.error || "send failed" },
      })
      return { nudgeId, sendStatus: "failed", sendError: result?.error || "send failed", sentAt: null }
    }

    const updated = await db.elecAmcRenewalNudge.update({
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
    await db.elecAmcRenewalNudge.update({
      where: { id: nudgeId },
      data: { sendStatus: "failed", sendError: err?.message || String(err) },
    })
    return { nudgeId, sendStatus: "failed", sendError: err?.message || String(err), sentAt: null }
  }
}

function buildDefaultMessage(
  customerName: string,
  endDate: string,
  price: number,
  months: number,
  coverage: string,
): string {
  const name = customerName ? ` ${customerName}` : ""
  const cov = coverage ? `\n\nCovers: ${coverage}` : ""
  return `Hi${name}, your AMC expires on ${endDate}. Renew for ₹${Math.round(price)} — ${months} months of priority service + parts cover.${cov}\n\nReply YES to renew.`
}

function buildCoverageText(c: {
  partsCovered: string | null
  labourCovered: boolean
  gasChargingCovered: boolean
  contractType: string
}): string {
  const parts: string[] = []
  if (c.labourCovered) parts.push("labour")
  if (c.gasChargingCovered) parts.push("gas charging")
  if (c.partsCovered) parts.push(`parts (${c.partsCovered})`)
  return parts.length ? `Same as before: ${parts.join(", ")}` : "Standard AMC coverage"
}

// ─── processRenewalResponses ──────────────────────────────────────────────────

export async function processRenewalResponses(
  tenantId: string,
): Promise<RenewalResponseProcessResult> {
  const pending = await db.elecAmcRenewalNudge.findMany({
    where: {
      tenantId,
      sendStatus: "sent",
      customerResponded: false,
      sentAt: { not: null },
    },
    select: { id: true, customerPhone: true, sentAt: true, amcContractId: true },
  })

  if (pending.length === 0) {
    return { matched: 0, accepted: 0, declined: 0, errors: [] }
  }

  const phones = Array.from(new Set(pending.map((n) => n.customerPhone)))
  const inboundByPhone = await collectInboundByPhone(tenantId, phones, pending.map((n) => n.sentAt!))

  let matched = 0
  let accepted = 0
  let declined = 0
  const errors: string[] = []

  for (const nudge of pending) {
    const inbounds = inboundByPhone.get(nudge.customerPhone) ?? []
    const after = inbounds.filter((m) => m.createdAt.getTime() >= nudge.sentAt!.getTime())
    if (after.length === 0) continue
    const latest = after.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]
    const body = (latest.content || "").toLowerCase().trim()
    matched++

    const isYes = YES_PATTERNS.some((p) => body.includes(p))
    const isNo = !isYes && NO_PATTERNS.some((p) => body.includes(p))

    if (isYes) {
      accepted++
      await db.elecAmcRenewalNudge.update({
        where: { id: nudge.id },
        data: {
          customerResponded: true,
          customerAccepted: true,
          customerResponseAt: new Date(),
        },
      })
      // Log a follow-up event — owner dashboard will surface "AMC renewal
      // accepted by customer" so the owner can confirm + create the new
      // contract via renewAmc.
      await logOwnerFollowUp(tenantId, "amc_renewal_accept", {
        nudgeId: nudge.id,
        amcContractId: nudge.amcContractId,
        customerPhone: nudge.customerPhone,
        acceptedAt: new Date().toISOString(),
      })
    } else if (isNo) {
      declined++
      await db.elecAmcRenewalNudge.update({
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

// ─── bulkSendDueRenewalNudges ──────────────────────────────────────────────────

export async function bulkSendDueRenewalNudges(
  tenantId: string,
): Promise<{ sent: number; failed: number; total: number }> {
  const due = await db.elecAmcRenewalNudge.findMany({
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
    const res = await sendRenewalNudge(tenantId, n.id)
    if (res.sendStatus === "sent") sent++
    else failed++
  }
  return { sent, failed, total: due.length }
}

// ─── getRenewalStats ───────────────────────────────────────────────────────────

export async function getRenewalStats(
  tenantId: string,
  dateRange: { from: Date; to: Date },
): Promise<RenewalStatsResult> {
  const where: any = {
    tenantId,
    scheduledAt: { gte: dateRange.from, lte: dateRange.to },
  }
  const all = await db.elecAmcRenewalNudge.findMany({
    where,
    select: {
      sendStatus: true, customerResponded: true, customerAccepted: true,
      amcContractId: true, newContractPrice: true,
    },
  })

  const totalScheduled = all.length
  const totalSent = all.filter((n) => n.sendStatus === "sent").length
  const totalDelivered = totalSent
  const totalResponded = all.filter((n) => n.customerResponded).length
  const totalAccepted = all.filter((n) => n.customerResponded && n.customerAccepted).length
  const totalDeclined = all.filter((n) => n.customerResponded && !n.customerAccepted).length

  // For each accepted nudge, check if the linked AMC contract was renewed
  // (i.e. a successor contract was created via renewAmc).
  let totalRenewed = 0
  let revenueGenerated = 0
  const accepted = all.filter((n) => n.customerResponded && n.customerAccepted)
  for (const a of accepted) {
    const renewed = await db.elecAmcContract.findFirst({
      where: { tenantId, renewedFromId: a.amcContractId },
      select: { contractPrice: true },
    })
    if (renewed) {
      totalRenewed++
      revenueGenerated += renewed.contractPrice ?? 0
    }
  }

  return {
    totalScheduled,
    totalSent,
    totalDelivered,
    totalResponded,
    totalAccepted,
    totalDeclined,
    totalRenewed,
    responseRate: totalSent ? Math.round((totalResponded / totalSent) * 1000) / 10 : 0,
    acceptedRate: totalResponded ? Math.round((totalAccepted / totalResponded) * 1000) / 10 : 0,
    conversionRate: totalSent ? Math.round((totalRenewed / totalSent) * 1000) / 10 : 0,
    revenueGenerated: Math.round(revenueGenerated),
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

async function getProductName(tenantId: string, productId: string | null): Promise<string> {
  if (!productId) return "your product"
  const p = await db.elecProduct.findFirst({
    where: { id: productId, tenantId },
    select: { name: true, brand: true },
  })
  if (!p) return "your product"
  return `${p.brand} ${p.name}`.trim()
}

async function collectInboundByPhone(
  tenantId: string,
  phones: string[],
  sinceList: Date[],
): Promise<Map<string, Array<{ content: string; createdAt: Date }>>> {
  const out = new Map<string, Array<{ content: string; createdAt: Date }>>()
  if (phones.length === 0) return out

  const earliest = new Date(Math.min(...sinceList.map((d) => d.getTime())))
  const lookbackFrom = new Date(Math.max(earliest.getTime(), Date.now() - 7 * 24 * 60 * 60 * 1000))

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
      data: { tenantId, eventType, properties: JSON.stringify(properties) },
    })
  } catch (err: any) {
    console.error("[amc-renewal-nudge] logOwnerFollowUp failed:", err?.message)
  }
}

function sha256(input: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const crypto = require("crypto") as typeof import("crypto")
  return crypto.createHash("sha256").update(input).digest("hex")
}
