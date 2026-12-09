// Broadcast Service — creates campaigns, resolves audience segments,
// tracks approval workflow, and executes sends via WhatsApp.
// Part of the AI Employee vision (Prompt 02).
//
// Lifecycle:
//   draft → pending_approval → approved → sending → sent (or failed/cancelled)
//
//   1. createBroadcast(tenantId, { name, message, audienceType, audienceFilter, ... })
//        Persists the broadcast as draft (or pending_approval if AI-generated).
//   2. getBroadcastRecipients(tenantId, audienceType, audienceFilter)
//        Resolves the audience:
//          - "all" → all opted-in Customers
//          - "segment" → members of a named segment
//          - "individuals" → specific phone list
//   3. approveBroadcast(broadcastId, userId)
//        Marks as approved, pre-creates BroadcastRecipient rows for each recipient.
//   4. executeBroadcast(broadcastId)
//        Sends each pending recipient via whatsapp-service.ts (dev mode = log only),
//        tracks sent/failed counts, marks broadcast as sent/failed.

import { db } from "./db"
import { sendMessage } from "./whatsapp-service"
import { logEvent } from "./api-helpers"
import { trackBroadcastUsage } from "./usage-tracker"

export type AudienceType = "all" | "segment" | "individuals"

export interface CreateBroadcastInput {
  name: string
  message: string
  channel?: string                 // whatsapp | sms | widget
  audienceType: AudienceType
  audienceFilter?: Record<string, any> // {segmentName: "vip"} or {phones: ["919876543210"]}
  scheduledAt?: Date | null
  aiGenerated?: boolean
  conversationId?: string | null
}

export interface RecipientPreview {
  customerId: string | null
  phone: string
  name: string | null
  segment: string | null
}

// ─── Create a broadcast ──────────────────────────────────────────────────────
export async function createBroadcast(tenantId: string, input: CreateBroadcastInput) {
  // Validate audience filter shape
  if (input.audienceType === "segment" && !input.audienceFilter?.segmentName && !input.audienceFilter?.segment) {
    throw new Error("Segment broadcasts require audienceFilter.segmentName or audienceFilter.segment")
  }
  if (input.audienceType === "individuals" && (!input.audienceFilter?.phones || !Array.isArray(input.audienceFilter.phones) || input.audienceFilter.phones.length === 0)) {
    throw new Error("Individuals broadcasts require a non-empty audienceFilter.phones array")
  }

  // Pre-compute recipient count for preview
  const recipients = await getBroadcastRecipients(tenantId, input.audienceType, input.audienceFilter || {})
  const recipientCount = recipients.length

  const status = input.aiGenerated ? "pending_approval" : "draft"

  const broadcast = await db.broadcast.create({
    data: {
      tenantId,
      name: input.name,
      message: input.message,
      channel: input.channel || "whatsapp",
      status,
      audienceType: input.audienceType,
      audienceFilter: input.audienceFilter ? JSON.stringify(input.audienceFilter) : null,
      recipientCount,
      scheduledAt: input.scheduledAt || null,
      aiGenerated: input.aiGenerated || false,
      conversationId: input.conversationId || null,
    },
  })

  // If AI-generated, log as an AI action proposal for the approvals queue
  if (input.aiGenerated) {
    await db.aiActionProposal.create({
      data: {
        tenantId,
        proposalType: "broadcast",
        title: input.name,
        description: input.message.slice(0, 250),
        actionData: JSON.stringify({
          broadcastId: broadcast.id,
          message: input.message,
          audienceType: input.audienceType,
          audienceFilter: input.audienceFilter,
          recipientCount,
        }),
        status: "pending",
        autonomyTier: 2,
        priority: "medium",
      },
    })
  }

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: {
      action: "broadcast_created",
      broadcastId: broadcast.id,
      audienceType: input.audienceType,
      recipientCount,
      aiGenerated: input.aiGenerated || false,
    },
  }).catch(() => {})

  return { broadcast, recipientCount, recipientsPreview: recipients.slice(0, 10) }
}

// ─── Resolve audience (returns customer/phone list) ─────────────────────────
export async function getBroadcastRecipients(
  tenantId: string,
  audienceType: AudienceType,
  audienceFilter: Record<string, any> = {}
): Promise<RecipientPreview[]> {
  if (audienceType === "all") {
    const customers = await db.customer.findMany({
      where: { tenantId, isOptedIn: true, phone: { not: null } },
      select: { id: true, phone: true, name: true, segment: true },
    })
    return customers
      .filter((c) => c.phone)
      .map((c) => ({ customerId: c.id, phone: c.phone!, name: c.name, segment: c.segment }))
  }

  if (audienceType === "segment") {
    const segmentName = audienceFilter.segmentName || audienceFilter.segment
    // Find by segment tag on Customer (the autoSegmentCustomer function uses string segments)
    const customers = await db.customer.findMany({
      where: { tenantId, isOptedIn: true, phone: { not: null }, segment: segmentName },
      select: { id: true, phone: true, name: true, segment: true },
    })
    if (customers.length === 0) {
      // Fall back to SegmentMembership records (manual segments). SegmentMembership
      // has a `customerId` foreign-key field but NOT a `customer` relation, so we
      // look up the Customer rows separately by their IDs.
      const segments = await db.segment.findMany({ where: { tenantId, name: segmentName } })
      const segmentIds = new Set(segments.map((s) => s.id))
      const memberships = await db.segmentMembership.findMany({
        where: { tenantId, removedAt: null, customerId: { not: null } },
        select: { id: true, customerId: true, segmentId: true },
      })
      const filtered = memberships.filter((m) => segmentIds.has(m.segmentId) && m.customerId)
      const customerIds = filtered.map((m) => m.customerId!).filter(Boolean)
      const segCustomers = customerIds.length > 0
        ? await db.customer.findMany({
            where: { tenantId, id: { in: customerIds }, phone: { not: null } },
            select: { id: true, phone: true, name: true, segment: true },
          })
        : []
      return segCustomers
        .filter((c) => c.phone)
        .map((c) => ({ customerId: c.id, phone: c.phone!, name: c.name, segment: c.segment }))
    }
    return customers
      .filter((c) => c.phone)
      .map((c) => ({ customerId: c.id, phone: c.phone!, name: c.name, segment: c.segment }))
  }

  if (audienceType === "individuals") {
    const phones: string[] = (audienceFilter.phones || []).map((p: string) => String(p).replace(/[^\d]/g, ""))
    if (phones.length === 0) return []
    // Look up customers by phone, else use phone-only with null customerId
    const customers = await db.customer.findMany({
      where: { tenantId, phone: { in: phones } },
      select: { id: true, phone: true, name: true, segment: true },
    })
    const byPhone = new Map(customers.map((c) => [c.phone!, c]))
    const out: RecipientPreview[] = []
    for (const p of phones) {
      const c = byPhone.get(p)
      if (c) {
        out.push({ customerId: c.id, phone: c.phone!, name: c.name, segment: c.segment })
      } else {
        out.push({ customerId: null, phone: p, name: null, segment: null })
      }
    }
    return out
  }

  return []
}

// ─── Approve a broadcast ──────────────────────────────────────────────────────
export async function approveBroadcast(broadcastId: string, userId: string, tenantId: string) {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status === "approved" || broadcast.status === "sending" || broadcast.status === "sent") {
    throw new Error(`Cannot approve broadcast in status "${broadcast.status}"`)
  }

  // Re-resolve recipients + create BroadcastRecipient rows
  const audienceFilter = broadcast.audienceFilter ? JSON.parse(broadcast.audienceFilter) : {}
  const recipients = await getBroadcastRecipients(tenantId, broadcast.audienceType as AudienceType, audienceFilter)

  // Use a transaction for atomicity
  await db.$transaction([
    db.broadcastRecipient.deleteMany({ where: { broadcastId } }),
    ...recipients.length > 0
      ? recipients.map((r) => db.broadcastRecipient.create({
          data: {
            broadcastId,
            customerId: r.customerId,
            phone: r.phone,
            name: r.name,
            status: "pending",
          },
        }))
      : [],
  ])

  const updated = await db.broadcast.update({
    where: { id: broadcastId },
    data: {
      status: "approved",
      approvedBy: userId,
      approvedAt: new Date(),
      recipientCount: recipients.length,
    },
  })

  // Update the AI action proposal (if linked)
  await db.aiActionProposal.updateMany({
    where: { tenantId, proposalType: "broadcast", actionData: { contains: broadcastId } },
    data: { status: "approved", approvedBy: userId, approvedAt: new Date() },
  }).catch(() => {})

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "broadcast_approved", broadcastId, recipientCount: recipients.length, userId },
  }).catch(() => {})

  return { broadcast: updated, recipientCount: recipients.length }
}

// ─── Reject a broadcast ──────────────────────────────────────────────────────
export async function rejectBroadcast(broadcastId: string, userId: string, tenantId: string, reason?: string) {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")

  const updated = await db.broadcast.update({
    where: { id: broadcastId },
    data: { status: "cancelled" },
  })

  // Update the AI action proposal (if linked)
  await db.aiActionProposal.updateMany({
    where: { tenantId, proposalType: "broadcast", actionData: { contains: broadcastId } },
    data: { status: "rejected", approvedBy: userId, approvedAt: new Date(), result: reason || "Rejected by owner" },
  }).catch(() => {})

  await logEvent({
    tenantId,
    eventType: "session_started",
    properties: { action: "broadcast_rejected", broadcastId, reason, userId },
  }).catch(() => {})

  return { broadcast: updated }
}

// ─── Execute a broadcast (send all pending recipients) ────────────────────────
export async function executeBroadcast(broadcastId: string): Promise<{ sent: number; failed: number; total: number }> {
  const broadcast = await db.broadcast.findUnique({
    where: { id: broadcastId },
    include: {
      recipients: {
        where: { status: "pending" },
        take: 1000, // cap per run
      },
    },
  })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status !== "approved" && broadcast.status !== "scheduled") {
    throw new Error(`Cannot execute broadcast in status "${broadcast.status}" — approve first`)
  }

  await db.broadcast.update({
    where: { id: broadcastId },
    data: { status: "sending" },
  })

  let sentCount = 0
  let failedCount = 0
  const total = broadcast.recipients.length

  // Send sequentially (WhatsApp Cloud API rate-limit safe) with small delay
  for (const recipient of broadcast.recipients) {
    try {
      const result = await sendMessage(recipient.phone, broadcast.message, undefined)
      if (result.success) {
        sentCount++
        await db.broadcastRecipient.update({
          where: { id: recipient.id },
          data: { status: "sent", sentAt: new Date() },
        })
      } else {
        failedCount++
        await db.broadcastRecipient.update({
          where: { id: recipient.id },
          data: { status: "failed", error: result.error || "Unknown error" },
        })
      }
    } catch (e: any) {
      failedCount++
      await db.broadcastRecipient.update({
        where: { id: recipient.id },
        data: { status: "failed", error: e?.message || String(e) },
      })
    }
    // Tiny delay between sends to avoid rate-limit (200ms)
    await new Promise((r) => setTimeout(r, 200))
  }

  // Update broadcast aggregates
  const newSentCount = broadcast.sentCount + sentCount
  const newFailedCount = broadcast.failedCount + failedCount
  const finalStatus = newSentCount + newFailedCount >= broadcast.recipientCount ? "sent" : "sending"
  await db.broadcast.update({
    where: { id: broadcastId },
    data: {
      status: finalStatus,
      sentCount: newSentCount,
      failedCount: newFailedCount,
      sentAt: finalStatus === "sent" ? new Date() : undefined,
    },
  })

  // ─── Usage tracking (Prompt P08) ────────────────────────────────────────
  // Track each sent message against the tenant's broadcast limit. Failures
  // don't count against the limit. Overage cost is computed in the tracker
  // and surfaced in the billing dashboard.
  if (sentCount > 0) {
    try {
      await trackBroadcastUsage(broadcast.tenantId, sentCount)
    } catch (e) {
      console.error("[broadcast-service] usage tracking failed:", e)
    }
  }

  await logEvent({
    tenantId: broadcast.tenantId,
    eventType: "session_started",
    properties: {
      action: "broadcast_executed",
      broadcastId,
      sent: sentCount,
      failed: failedCount,
      total,
    },
  }).catch(() => {})

  return { sent: sentCount, failed: failedCount, total }
}

// ─── List broadcasts (with optional status filter) ──────────────────────────
export async function listBroadcasts(tenantId: string, status?: string, limit = 50) {
  const where: any = { tenantId }
  if (status) where.status = status
  return db.broadcast.findMany({
    where,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { _count: { select: { recipients: true } } },
  })
}

// ─── Get a broadcast detail ──────────────────────────────────────────────────
export async function getBroadcastDetail(tenantId: string, broadcastId: string) {
  const broadcast = await db.broadcast.findFirst({
    where: { id: broadcastId, tenantId },
    include: {
      recipients: {
        orderBy: { createdAt: "asc" },
        take: 500,
        select: { id: true, phone: true, name: true, status: true, sentAt: true, error: true },
      },
    },
  })
  if (!broadcast) return null
  return broadcast
}

// ─── Update broadcast (schedule / edit draft) ───────────────────────────────
export async function updateBroadcast(
  tenantId: string,
  broadcastId: string,
  patch: {
    name?: string
    message?: string
    status?: string
    scheduledAt?: Date | null
    audienceType?: AudienceType
    audienceFilter?: Record<string, any>
  }
) {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status === "sent" || broadcast.status === "sending") {
    throw new Error("Cannot edit a sent/sending broadcast")
  }

  const data: any = {}
  if (patch.name !== undefined) data.name = patch.name
  if (patch.message !== undefined) data.message = patch.message
  if (patch.status !== undefined) data.status = patch.status
  if (patch.scheduledAt !== undefined) data.scheduledAt = patch.scheduledAt
  if (patch.audienceType !== undefined) data.audienceType = patch.audienceType
  if (patch.audienceFilter !== undefined) data.audienceFilter = JSON.stringify(patch.audienceFilter)

  // If audience changed, recompute recipient count
  if (patch.audienceType !== undefined || patch.audienceFilter !== undefined) {
    const recipients = await getBroadcastRecipients(
      tenantId,
      patch.audienceType || (broadcast.audienceType as AudienceType),
      patch.audienceFilter || (broadcast.audienceFilter ? JSON.parse(broadcast.audienceFilter) : {})
    )
    data.recipientCount = recipients.length
  }

  return db.broadcast.update({ where: { id: broadcastId }, data })
}

// ─── Delete a broadcast ──────────────────────────────────────────────────────
export async function deleteBroadcast(tenantId: string, broadcastId: string) {
  const broadcast = await db.broadcast.findFirst({ where: { id: broadcastId, tenantId } })
  if (!broadcast) throw new Error("Broadcast not found")
  if (broadcast.status === "sending") throw new Error("Cannot delete a sending broadcast")
  await db.broadcast.delete({ where: { id: broadcastId } })
  return { success: true }
}
