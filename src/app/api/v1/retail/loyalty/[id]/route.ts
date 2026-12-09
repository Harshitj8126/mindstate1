import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { getAuthContext, json, errorResponse, logEvent } from "@/lib/api-helpers"
import { z } from "zod"

const TIER_THRESHOLDS: Record<string, number> = {
  bronze: 0,
  silver: 5000,
  gold: 15000,
  platinum: 40000,
}

function deriveTier(totalSpent: number): string {
  if (totalSpent >= TIER_THRESHOLDS.platinum) return "platinum"
  if (totalSpent >= TIER_THRESHOLDS.gold) return "gold"
  if (totalSpent >= TIER_THRESHOLDS.silver) return "silver"
  return "bronze"
}

const updateSchema = z.object({
  name: z.string().min(1).optional(),
  phone: z.string().min(6).optional(),
  email: z.string().email().optional().nullable(),
  address: z.string().optional().nullable(),
  pointsBalance: z.number().int().min(0).optional(),
  totalSpent: z.number().min(0).optional(),
  visitsCount: z.number().int().min(0).optional(),
  lastVisit: z.string().optional().nullable(),
  tier: z.enum(["bronze", "silver", "gold", "platinum"]).optional(),
  notes: z.string().optional().nullable(),
  // Convenience: add a points delta and a spend entry that updates balance & totalSpent
  addPoints: z.number().int().optional(),
  addSpend: z.number().min(0).optional(),
})

// ─── PATCH /api/v1/retail/loyalty/[id] ──────────────────────────────────────
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Retail Loyalty module is only available for kirana / retail stores", 403)
  }

  const body = await req.json().catch(() => ({}))
  const parsed = updateSchema.safeParse(body)
  if (!parsed.success) return errorResponse(parsed.error.issues[0]?.message || "Invalid input", 422)

  const existing = await db.kiranaLoyaltyCustomer.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Loyalty customer not found", 404)

  // Phone uniqueness check (when changing)
  if (parsed.data.phone && parsed.data.phone !== existing.phone) {
    const conflict = await db.kiranaLoyaltyCustomer.findFirst({
      where: { tenantId: ctx.tenant.id, phone: parsed.data.phone, NOT: { id } },
    })
    if (conflict) return errorResponse("Another customer already uses this phone number", 409)
  }

  const { lastVisit, email, address, notes, tier, addPoints, addSpend, ...rest } = parsed.data
  const data: any = { ...rest }

  // Apply points delta (can be negative for redemption)
  if (addPoints !== undefined) {
    const newBalance = Math.max(0, (existing.pointsBalance || 0) + addPoints)
    data.pointsBalance = newBalance
  }
  // Apply spend (increases totalSpent + bumps visitsCount + lastVisit)
  if (addSpend !== undefined && addSpend > 0) {
    const newTotalSpent = (existing.totalSpent || 0) + addSpend
    data.totalSpent = newTotalSpent
    data.visitsCount = (existing.visitsCount || 0) + 1
    data.lastVisit = new Date()
    // Auto-promote tier if spend crosses threshold (unless caller explicitly pinned tier)
    if (!tier) data.tier = deriveTier(newTotalSpent)
  }

  if (email !== undefined) data.email = email || null
  if (address !== undefined) data.address = address || null
  if (notes !== undefined) data.notes = notes || null
  if (lastVisit !== undefined) data.lastVisit = lastVisit ? new Date(lastVisit) : null
  // Explicit tier override (or auto-derive from a freshly set totalSpent)
  if (tier) {
    data.tier = tier
  } else if (parsed.data.totalSpent !== undefined && !addSpend) {
    data.tier = deriveTier(parsed.data.totalSpent)
  }

  const customer = await db.kiranaLoyaltyCustomer.update({ where: { id }, data })

  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "retail_loyalty_customer_updated",
    properties: {
      customerId: id,
      prevTier: existing.tier,
      newTier: customer.tier,
      pointsDelta: addPoints || 0,
      spendDelta: addSpend || 0,
      prevPoints: existing.pointsBalance,
      newPoints: customer.pointsBalance,
      prevSpent: existing.totalSpent,
      newSpent: customer.totalSpent,
    },
  })
  return json({ customer })
}

// ─── DELETE /api/v1/retail/loyalty/[id] ─────────────────────────────────────
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAuthContext(req)
  if (!ctx) return errorResponse("Not authenticated", 401)
  const { id } = await params

  if (ctx.tenant.businessType !== "retail") {
    return errorResponse("Retail Loyalty module is only available for kirana / retail stores", 403)
  }

  const existing = await db.kiranaLoyaltyCustomer.findFirst({ where: { id, tenantId: ctx.tenant.id } })
  if (!existing) return errorResponse("Loyalty customer not found", 404)

  await db.kiranaLoyaltyCustomer.delete({ where: { id } })
  await logEvent({
    tenantId: ctx.tenant.id,
    eventType: "retail_loyalty_customer_deleted",
    properties: { customerId: id, name: existing.name, phone: existing.phone, tier: existing.tier },
  })
  return json({ success: true })
}
