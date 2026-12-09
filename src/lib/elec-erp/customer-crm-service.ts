// customer-crm-service.ts — Customer 360° view for electronics retail.
//
// Electronics ERP Phase 1.
//
// A customer is identified by phone (no separate Customer table for Phase
// 1 — the customer's identity is the customerPhone column on ElecSale +
// ElecServiceRequest + ElecAmcContract + ElecExchange).
//
// Loyalty tiers (by lifetime spend):
//   Bronze   ₹0      – ₹50,000
//   Silver   ₹50,000 – ₹2,00,000
//   Gold     ₹2,00,000 – ₹5,00,000
//   Platinum ₹5,00,000+

import { db } from "../db"

// ─── Types ────────────────────────────────────────────────────────────────────

export type LoyaltyTier = "Bronze" | "Silver" | "Gold" | "Platinum"

export interface CustomerProfile {
  name: string
  phone: string
  totalPurchases: number
  totalSpent: number
  totalServiceRequests: number
  loyaltyTier: LoyaltyTier
  lifetimeValue: number
}

// ─── getCustomerProfile ────────────────────────────────────────────────────────

export async function getCustomerProfile(
  tenantId: string,
  customerPhone: string,
): Promise<CustomerProfile | null> {
  const [sales, serviceCount] = await Promise.all([
    db.elecSale.findMany({
      where: { tenantId, customerPhone, status: { in: ["sold", "exchanged"] } },
      select: { customerName: true, salePrice: true },
    }),
    db.elecServiceRequest.count({
      where: { tenantId, customerPhone },
    }),
  ])

  if (sales.length === 0 && serviceCount === 0) return null

  const totalSpent = sales.reduce((s, sale) => s + sale.salePrice, 0)
  const name = sales[0]?.customerName || "Unknown"

  return {
    name,
    phone: customerPhone,
    totalPurchases: sales.length,
    totalSpent: round2(totalSpent),
    totalServiceRequests: serviceCount,
    loyaltyTier: tierFromSpend(totalSpent),
    lifetimeValue: round2(totalSpent),
  }
}

// ─── getCustomerPurchaseHistory ───────────────────────────────────────────────

export async function getCustomerPurchaseHistory(tenantId: string, customerPhone: string) {
  const sales = await db.elecSale.findMany({
    where: { tenantId, customerPhone },
    orderBy: { saleDate: "desc" },
    select: {
      id: true, invoiceNumber: true, saleDate: true, salePrice: true,
      status: true, serialNumber: true,
      product: { select: { id: true, name: true, brand: true, model: true, category: true } },
      warrantyEndDate: true,
      universalInvoiceId: true,
      warrantyCards: {
        select: { id: true, imageUrl: true, warrantyEndDate: true, provider: true },
      },
    },
  })
  return sales
}

// ─── getCustomerServiceHistory ────────────────────────────────────────────────

export async function getCustomerServiceHistory(tenantId: string, customerPhone: string) {
  const requests = await db.elecServiceRequest.findMany({
    where: { tenantId, customerPhone },
    orderBy: { createdAt: "desc" },
    include: {
      technician: { select: { id: true, name: true, phone: true, rating: true } },
      visits: {
        take: 5,
        orderBy: { scheduledAt: "desc" },
        select: {
          id: true, visitNumber: true, scheduledAt: true, arrivedAt: true,
          completedAt: true, status: true, diagnosisText: true, totalCost: true,
          customerRating: true,
        },
      },
      sale: {
        select: { id: true, invoiceNumber: true, product: { select: { name: true, brand: true } } },
      },
    },
  })
  return requests
}

// ─── getCustomerLoyalty ──────────────────────────────────────────────────────

export async function getCustomerLoyalty(
  tenantId: string,
  customerPhone: string,
): Promise<{ phone: string; tier: LoyaltyTier; lifetimeValue: number; loyaltyEarned: number } | null> {
  const sales = await db.elecSale.findMany({
    where: { tenantId, customerPhone, status: { in: ["sold", "exchanged"] } },
    select: { salePrice: true, loyaltyEarned: true },
  })
  if (sales.length === 0) return null
  const lifetimeValue = sales.reduce((s, sale) => s + sale.salePrice, 0)
  const loyaltyEarned = sales.reduce((s, sale) => s + (sale.loyaltyEarned || 0), 0)
  return {
    phone: customerPhone,
    tier: tierFromSpend(lifetimeValue),
    lifetimeValue: round2(lifetimeValue),
    loyaltyEarned,
  }
}

// ─── getTopCustomers ──────────────────────────────────────────────────────────

export async function getTopCustomers(
  tenantId: string,
  topN: number = 20,
) {
  const sales = await db.elecSale.findMany({
    where: { tenantId, status: { in: ["sold", "exchanged"] } },
    select: {
      customerPhone: true, customerName: true, salePrice: true,
    },
  })

  const byPhone = new Map<string, {
    customerPhone: string
    customerName: string
    lifetimeValue: number
    totalPurchases: number
  }>()

  for (const sale of sales) {
    if (!sale.customerPhone) continue
    const entry = byPhone.get(sale.customerPhone) ?? {
      customerPhone: sale.customerPhone,
      customerName: sale.customerName,
      lifetimeValue: 0,
      totalPurchases: 0,
    }
    entry.lifetimeValue += sale.salePrice
    entry.totalPurchases += 1
    byPhone.set(sale.customerPhone, entry)
  }

  return Array.from(byPhone.values())
    .sort((a, b) => b.lifetimeValue - a.lifetimeValue)
    .slice(0, topN)
    .map((c) => ({
      ...c,
      lifetimeValue: round2(c.lifetimeValue),
      tier: tierFromSpend(c.lifetimeValue),
    }))
}

// ─── getCustomersByTier ───────────────────────────────────────────────────────

export async function getCustomersByTier(
  tenantId: string,
  tier: LoyaltyTier,
): Promise<any[]> {
  const top = await getTopCustomers(tenantId, 10_000)
  return top.filter((c) => c.tier === tier)
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function tierFromSpend(spend: number): LoyaltyTier {
  if (spend >= 1_000_000) return "Platinum"
  if (spend >= 500_000) return "Gold"
  if (spend >= 200_000) return "Silver"
  if (spend >= 50_000) return "Silver"
  return "Bronze"
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100
}
