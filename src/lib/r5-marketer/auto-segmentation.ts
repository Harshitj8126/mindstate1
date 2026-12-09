// src/lib/r5-marketer/auto-segmentation.ts
//
// R5 Marketer — Phase 1B: Auto-Segmentation Engine.
//
// Creates/updates 7 auto-computed customer segments based on LTV, churn
// risk, purchase history, and engagement. Called by the daily tick cron
// before opportunity detection.

import { db } from "@/lib/db"

// ─── Segment definitions ────────────────────────────────────────────────────

interface SegmentDefinition {
  name: string
  description: string
  criteria: (tenantId: string) => Promise<{ id: string; name: string | null; phone: string | null }[]>
}

const SEGMENT_DEFINITIONS: SegmentDefinition[] = [
  {
    name: "VIP",
    description: "lifetimeValue > ₹50,000 + totalOrders > 20",
    criteria: async (tenantId) => db.customer.findMany({
      where: { tenantId, lifetimeValue: { gt: 50000 }, totalOrders: { gt: 20 } },
      select: { id: true, name: true, phone: true },
    }),
  },
  {
    name: "Regular",
    description: "lifetimeValue > ₹5,000 + totalOrders > 5",
    criteria: async (tenantId) => db.customer.findMany({
      where: { tenantId, lifetimeValue: { gt: 5000 }, totalOrders: { gt: 5 } },
      select: { id: true, name: true, phone: true },
    }),
  },
  {
    name: "At-Risk",
    description: "churnRiskScore > 70",
    criteria: async (tenantId) => db.customer.findMany({
      where: { tenantId, churnRiskScore: { gt: 70 } },
      select: { id: true, name: true, phone: true },
    }),
  },
  {
    name: "Churned",
    description: "lastVisitAt > 90 days ago + totalOrders > 0",
    criteria: async (tenantId) => {
      const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000)
      return db.customer.findMany({
        where: { tenantId, lastVisitAt: { lt: ninetyDaysAgo }, totalOrders: { gt: 0 } },
        select: { id: true, name: true, phone: true },
      })
    },
  },
  {
    name: "New",
    description: "createdAt < 30 days ago",
    criteria: async (tenantId) => {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      return db.customer.findMany({
        where: { tenantId, createdAt: { gte: thirtyDaysAgo } },
        select: { id: true, name: true, phone: true },
      })
    },
  },
  {
    name: "High-LTV",
    description: "lifetimeValue > ₹25,000",
    criteria: async (tenantId) => db.customer.findMany({
      where: { tenantId, lifetimeValue: { gt: 25000 } },
      select: { id: true, name: true, phone: true },
    }),
  },
  {
    name: "Low-Engagement",
    description: "lastVisitAt > 45 days + churnRiskScore > 50",
    criteria: async (tenantId) => {
      const fortyFiveDaysAgo = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000)
      return db.customer.findMany({
        where: { tenantId, lastVisitAt: { lt: fortyFiveDaysAgo }, churnRiskScore: { gt: 50 } },
        select: { id: true, name: true, phone: true },
      })
    },
  },
]

// ─── 2.1 autoSegmentCustomers ────────────────────────────────────────────────

export async function autoSegmentCustomers(tenantId: string): Promise<{ created: number; updated: number }> {
  let created = 0
  let updated = 0

  for (const def of SEGMENT_DEFINITIONS) {
    try {
      // Find or create the Segment row (isAuto: true)
      let segment = await db.segment.findFirst({
        where: { tenantId, name: def.name, isAuto: true },
        select: { id: true, memberCount: true },
      })

      if (!segment) {
        segment = await db.segment.create({
          data: {
            tenantId,
            name: def.name,
            description: def.description,
            criteria: JSON.stringify({ auto: true }),
            isAuto: true,
            memberCount: 0,
          },
          select: { id: true, memberCount: true },
        })
        created++
      }

      // Compute the member list
      const members = await def.criteria(tenantId)

      // Remove old memberships (soft-delete by setting removedAt)
      await db.segmentMembership.updateMany({
        where: { segmentId: segment.id, removedAt: null },
        data: { removedAt: new Date() },
      }).catch(() => {})

      // Add new memberships
      for (const member of members) {
        try {
          await db.segmentMembership.create({
            data: {
              segmentId: segment.id,
              tenantId,
              customerId: member.id,
              customerPhone: member.phone,
            },
          }).catch(() => {})
        } catch {}
      }

      // Update the member count
      await db.segment.update({
        where: { id: segment.id },
        data: { memberCount: members.length },
      })
      updated++
    } catch (err: any) {
      console.error(`[r5-segmentation] segment "${def.name}" failed:`, err?.message || err)
    }
  }

  return { created, updated }
}

// ─── 2.2 getSegmentMembers (helper) ──────────────────────────────────────────

export async function getSegmentMembers(tenantId: string, segmentName: string): Promise<Array<{ customerId: string | null; customerPhone: string | null; customerName: string | null }>> {
  const segment = await db.segment.findFirst({
    where: { tenantId, name: segmentName },
    select: { id: true },
  })
  if (!segment) return []

  const memberships = await db.segmentMembership.findMany({
    where: { segmentId: segment.id, removedAt: null },
    select: { customerId: true, customerPhone: true },
    take: 500,
  })

  // Look up customer names
  const result: Array<{ customerId: string | null; customerPhone: string | null; customerName: string | null }> = []
  for (const m of memberships) {
    let name: string | null = null
    if (m.customerId) {
      const customer = await db.customer.findUnique({ where: { id: m.customerId }, select: { name: true } }).catch(() => null)
      name = customer?.name || null
    }
    result.push({ customerId: m.customerId, customerPhone: m.customerPhone, customerName: name })
  }
  return result
}
