import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── PATCH /api/v1/segments/[id] ───────────────────────────────────────────
// Update segment metadata or re-resolve membership. Use action:
//   { action: "update", name, description, color, criteria }
//     — updates the segment metadata + (if criteria provided) re-resolves
//       memberships (deletes old + creates new).
//   { action: "add_members", customerIds: [...] }
//     — explicitly add members by customer ID
//   { action: "remove_members", customerIds: [...] }
//     — explicitly remove members (sets removedAt = now)
//   { action: "rename", name }  — quick rename without touching members
const patchSchema = z.object({
  action: z.enum(["update", "add_members", "remove_members", "rename"]).default("update"),
  name: z.string().min(1).max(120).optional(),
  description: z.string().nullable().optional(),
  color: z.string().optional(),
  criteria: z.record(z.string(), z.any()).optional(),
  customerIds: z.array(z.string()).optional(),
})

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const body = await req.json().catch(() => ({}))
  const parsed = patchSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.segment.findFirst({
    where: { id, tenantId: ctx.tenant.id },
  })
  if (!existing) return errorResponse("Segment not found", 404)

  // ─── Update (metadata + optional criteria re-resolution) ────────────────
  if (parsed.data.action === "update" || parsed.data.action === "rename") {
    const data: any = {}
    if (parsed.data.name !== undefined) data.name = parsed.data.name
    if (parsed.data.description !== undefined) data.description = parsed.data.description
    if (parsed.data.color !== undefined) data.color = parsed.data.color

    // If criteria was provided on an "update" action, re-resolve members
    if (parsed.data.action === "update" && parsed.data.criteria) {
      data.criteria = JSON.stringify(parsed.data.criteria)
      // Resolve criteria to a fresh customer list (inlined below to avoid a
      // cross-file circular import).
      const members = await resolveSegmentMembersForThis(ctx.tenant.id, parsed.data.criteria)
      // Mark all current memberships as removed, then re-create
      await db.segmentMembership.updateMany({
        where: { segmentId: id, removedAt: null },
        data: { removedAt: new Date() },
      })
      if (members.length > 0) {
        await db.segmentMembership.createMany({
          data: members.map((c) => ({
            segmentId: id,
            tenantId: ctx.tenant.id,
            customerId: c.id,
            customerPhone: c.phone,
          })),
        })
      }
      data.memberCount = members.length
    }

    const updated = await db.segment.update({ where: { id }, data })
    await logEvent({
      tenantId: ctx.tenant.id,
      eventType: "session_started",
      properties: { action: "segment_updated", segmentId: id, fields: Object.keys(data) },
    }).catch(() => {})
    return json({ segment: updated })
  }

  // ─── Add explicit members ─────────────────────────────────────────────────
  if (parsed.data.action === "add_members") {
    if (!parsed.data.customerIds || parsed.data.customerIds.length === 0) {
      return errorResponse("customerIds required for add_members action", 422)
    }
    // Verify each customer exists + belongs to this tenant
    const customers = await db.customer.findMany({
      where: { id: { in: parsed.data.customerIds }, tenantId: ctx.tenant.id },
      select: { id: true, phone: true },
    })
    const foundIds = new Set(customers.map((c) => c.id))
    const missing = parsed.data.customerIds.filter((cid) => !foundIds.has(cid))
    if (missing.length > 0) {
      return errorResponse(`Customers not found: ${missing.join(", ")}`, 404)
    }

    // Idempotent: skip customers already active in this segment
    const existingActive = await db.segmentMembership.findMany({
      where: { segmentId: id, customerId: { in: parsed.data.customerIds }, removedAt: null },
      select: { customerId: true },
    })
    const activeIds = new Set(existingActive.map((m) => m.customerId))
    const toAdd = customers.filter((c) => !activeIds.has(c.id))

    if (toAdd.length > 0) {
      // For previously-removed memberships, reactivate them instead of creating duplicates
      const previouslyRemoved = await db.segmentMembership.findMany({
        where: { segmentId: id, customerId: { in: toAdd.map((c) => c.id) }, removedAt: { not: null } },
        select: { id: true, customerId: true },
      })
      const previouslyRemovedIds = new Set(previouslyRemoved.map((m) => m.customerId))
      const trulyNew = toAdd.filter((c) => !previouslyRemovedIds.has(c.id))
      const toReactivate = previouslyRemoved.filter((m) => true)

      if (toReactivate.length > 0) {
        await db.segmentMembership.updateMany({
          where: { id: { in: toReactivate.map((m) => m.id) } },
          data: { removedAt: null },
        })
      }
      if (trulyNew.length > 0) {
        await db.segmentMembership.createMany({
          data: trulyNew.map((c) => ({
            segmentId: id,
            tenantId: ctx.tenant.id,
            customerId: c.id,
            customerPhone: c.phone,
          })),
        })
      }
    }

    const updatedCount = await db.segmentMembership.count({
      where: { segmentId: id, removedAt: null },
    })
    await db.segment.update({ where: { id }, data: { memberCount: updatedCount } })
    return json({ segmentId: id, addedCount: toAdd.length, totalMembers: updatedCount })
  }

  // ─── Remove explicit members ─────────────────────────────────────────────
  if (parsed.data.action === "remove_members") {
    if (!parsed.data.customerIds || parsed.data.customerIds.length === 0) {
      return errorResponse("customerIds required for remove_members action", 422)
    }
    await db.segmentMembership.updateMany({
      where: { segmentId: id, customerId: { in: parsed.data.customerIds }, removedAt: null },
      data: { removedAt: new Date() },
    })
    const updatedCount = await db.segmentMembership.count({
      where: { segmentId: id, removedAt: null },
    })
    await db.segment.update({ where: { id }, data: { memberCount: updatedCount } })
    return json({ segmentId: id, removedCount: parsed.data.customerIds.length, totalMembers: updatedCount })
  }

  return errorResponse(`Unknown action: ${parsed.data.action}`, 422)
}

// ─── DELETE /api/v1/segments/[id] ───────────────────────────────────────────
// Hard-delete a segment + all its memberships. Use this for cleanup; for a
// soft-remove, consider setting status:archived via PATCH (when status field
// is added).
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  const existing = await db.segment.findFirst({
    where: { id, tenantId: ctx.tenant.id },
    select: { id: true },
  })
  if (!existing) return errorResponse("Segment not found", 404)

  await db.segment.delete({ where: { id } })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "segment_deleted", segmentId: id },
  }).catch(() => {})

  return json({ success: true, id })
}

// ─── Local copy of segment member resolver (avoids cross-file import) ─────
// Matches the logic in /api/v1/segments/route.ts.
async function resolveSegmentMembersForThis(tenantId: string, criteria: Record<string, any>) {
  const where: any = { tenantId }
  if (Array.isArray(criteria.segments) && criteria.segments.length > 0) {
    where.segment = { in: criteria.segments }
  }
  if (typeof criteria.minLTV === "number") {
    where.lifetimeValue = { ...(where.lifetimeValue || {}), gte: criteria.minLTV }
  }
  if (typeof criteria.maxLTV === "number") {
    where.lifetimeValue = { ...(where.lifetimeValue || {}), lte: criteria.maxLTV }
  }
  if (typeof criteria.minOrders === "number") {
    where.totalOrders = { gte: criteria.minOrders }
  }
  if (typeof criteria.maxDaysSinceVisit === "number") {
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - criteria.maxDaysSinceVisit)
    where.lastVisitAt = { gte: cutoff }
  }
  if (typeof criteria.minDaysSinceVisit === "number") {
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - criteria.minDaysSinceVisit)
    where.OR = [{ lastVisitAt: null }, { lastVisitAt: { lt: cutoff } }]
  }
  if (typeof criteria.city === "string" && criteria.city.length > 0) {
    where.city = criteria.city
  }
  if (Array.isArray(criteria.phones) && criteria.phones.length > 0) {
    where.phone = { in: criteria.phones }
  }

  let customers = await db.customer.findMany({
    where,
    select: { id: true, name: true, phone: true, tags: true },
    take: 5000,
  })

  if (Array.isArray(criteria.tags) && criteria.tags.length > 0) {
    customers = customers.filter((c) => {
      if (!c.tags) return false
      try {
        const arr = JSON.parse(c.tags)
        if (!Array.isArray(arr)) return false
        return criteria.tags.some((t: string) => arr.includes(t))
      } catch {
        return false
      }
    })
  }

  return customers
}
