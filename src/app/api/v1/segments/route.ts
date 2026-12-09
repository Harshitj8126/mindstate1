import { NextRequest } from "next/server"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { db } from "@/lib/db"
import { z } from "zod"

// ─── GET /api/v1/segments?includeMembers=true ──────────────────────────────
// Lists all Segment rows for the tenant. Optional ?includeMembers=true
// attaches the membership count and a 10-row sample of members.
export async function GET(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const includeMembers = req.nextUrl.searchParams.get("includeMembers") === "true"

  const segments = await db.segment.findMany({
    where: { tenantId: ctx.tenant.id },
    orderBy: { createdAt: "desc" },
    include: {
      memberships: {
        where: { removedAt: null },
        take: 10,
        orderBy: { addedAt: "desc" },
        select: { id: true, customerId: true, customerPhone: true, addedAt: true },
      },
    },
  })

  // When includeMembers=true, also fetch customer details for the sample
  // memberships by customerId. Done in a separate query because the
  // SegmentMembership↔Customer relation isn't declared in the Prisma schema
  // (customerId is just a plain FK column on SegmentMembership).
  let customerById = new Map<string, { id: string; name: string | null; phone: string | null; segment: string; lifetimeValue: number }>()
  if (includeMembers) {
    const customerIds = segments
      .flatMap((s) => s.memberships.map((m) => m.customerId))
      .filter((id): id is string => !!id)
    if (customerIds.length > 0) {
      const customers = await db.customer.findMany({
        where: { id: { in: customerIds }, tenantId: ctx.tenant.id },
        select: { id: true, name: true, phone: true, segment: true, lifetimeValue: true },
      })
      customerById = new Map(customers.map((c) => [c.id, c]))
    }
  }

  // Count active memberships per segment in one query
  const memberCounts = await db.segmentMembership.groupBy({
    by: ["segmentId"],
    where: {
      segmentId: { in: segments.map((s) => s.id) },
      removedAt: null,
    },
    _count: true,
  })
  const memberCountBySegment = new Map(memberCounts.map((m) => [m.segmentId, m._count]))

  return json({
    segments: segments.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      criteria: s.criteria,
      color: s.color,
      isAuto: s.isAuto,
      memberCount: memberCountBySegment.get(s.id) ?? s.memberCount,
      createdAt: s.createdAt,
      updatedAt: s.updatedAt,
      sampleMembers: includeMembers
        ? s.memberships
            .map((m) => {
              const c = m.customerId ? customerById.get(m.customerId) : null
              return c ? { id: c.id, name: c.name, phone: c.phone, segment: c.segment, lifetimeValue: c.lifetimeValue } : null
            })
            .filter((x): x is NonNullable<typeof x> => x !== null)
        : undefined,
    })),
  })
}

// ─── POST /api/v1/segments ──────────────────────────────────────────────────
// Create a new manual segment with criteria. Criteria is a JSON blob like:
//   { minLTV: 10000, maxDaysSinceVisit: 30, segments: ["vip"], tags: ["chronic"] }
// After creating the segment, we resolve customers matching the criteria and
// create SegmentMembership rows for each — this is the "manual segment" path.
// (autoSegmentCustomer writes directly to Customer.segment for auto-segments.)
const createSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().optional(),
  criteria: z.record(z.string(), z.any()).default({}),
  color: z.string().optional(),
})

export async function POST(req: NextRequest) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)

  const body = await req.json().catch(() => ({}))
  const parsed = createSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const segment = await db.segment.create({
    data: {
      tenantId: ctx.tenant.id,
      name: parsed.data.name,
      description: parsed.data.description || null,
      criteria: JSON.stringify(parsed.data.criteria),
      color: parsed.data.color || "#145A32",
      isAuto: false,
    },
  })

  // Resolve matching customers + create memberships
  const members = await resolveSegmentMembers(ctx.tenant.id, parsed.data.criteria)
  if (members.length > 0) {
    await db.segmentMembership.createMany({
      data: members.map((c) => ({
        segmentId: segment.id,
        tenantId: ctx.tenant.id,
        customerId: c.id,
        customerPhone: c.phone,
      })),
    })
    await db.segment.update({
      where: { id: segment.id },
      data: { memberCount: members.length },
    })
  }

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "session_started",
    properties: { action: "segment_created", segmentId: segment.id, memberCount: members.length },
  }).catch(() => {})

  return json({ segment, memberCount: members.length }, 201)
}

// ─── Helper: resolve customers matching a criteria JSON ─────────────────────
// Supported criteria keys:
//   segments: ["vip", "regular"]   → Customer.segment IN [...]
//   minLTV: number                 → Customer.lifetimeValue >= n
//   maxLTV: number                 → Customer.lifetimeValue <= n
//   minOrders: number              → Customer.totalOrders >= n
//   maxDaysSinceVisit: number      → Customer.lastVisitAt within last N days
//   minDaysSinceVisit: number      → Customer.lastVisitAt NOT within last N days
//   tags: ["chronic", ...]         → Customer.tags JSON LIKE any tag
//   phones: ["919876543210", ...]  → explicit phone list
//   city: string                   → Customer.city == string
async function resolveSegmentMembers(tenantId: string, criteria: Record<string, any>) {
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
    // lastVisitAt is null or older than cutoff — meaning hasn't visited in N+ days
    where.OR = [
      { lastVisitAt: null },
      { lastVisitAt: { lt: cutoff } },
    ]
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
    take: 5000, // safety cap
  })

  // Tags filter — Prisma can't natively LIKE on JSON, so we do it in-app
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
