// customer-ltv-recompute-service.ts — Cron-driven LTV recompute.
// MSME ERP Phase 3.

import { db } from "../db"
import { computeCustomerLtv, getVipCustomers } from "./crm-msme-service"

export async function recomputeAllLtv(tenantId: string) {
  // Find all contacts with at least 1 paid invoice.
  const contacts = await db.universalInvoice.findMany({
    where: { tenantId, paymentStatus: "paid", customerId: { not: null } },
    select: { customerId: true },
    distinct: ["customerId"],
  })
  let count = 0
  for (const c of contacts) {
    if (c.customerId) {
      await computeCustomerLtv(tenantId, c.customerId)
      count++
    }
  }
  return count
}

export async function getVipSuggestions(tenantId: string) {
  const vip = await getVipCustomers(tenantId, 10)
  return vip.map(v => ({
    contactId: v.contactId,
    totalRevenue: v.totalRevenue,
    suggestion: `VIP customer (RFM ${v.rfmScore}) — offer loyalty discount + request referral.`,
  }))
}
