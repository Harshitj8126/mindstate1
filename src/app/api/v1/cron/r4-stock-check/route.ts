import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"

export const runtime = "nodejs"
export const maxDuration = 60

// GET/POST /api/v1/cron/r4-stock-check?secret=R4_CRON_SECRET
//
// Runs every 15 minutes. For each tenant with R4 active:
//   1. Re-register event subscriptions (serverless cold-start fix)
//   2. Urgent stock check (daysToOut < 3 → urgent reorder)
//   3. Active PO delivery status check (POs due today/tomorrow → GRN proposal)
//   4. Recall alert check (ElecProduct.recallAlert → quarantineRecallAlert)
//   5. BIS cert expiry check (bisCertExpiry < 7 days → generateBisExpiryAlert)

async function runCron() {
  const tenants = await db.tenant.findMany({
    where: {
      aiRoleConfigs: { some: { roleId: "R4", isActive: true } },
      status: "active",
    },
    select: { id: true, name: true, businessType: true },
  })

  // Re-register event subscriptions (serverless cold-start fix — Do Not #6)
  try {
    const { initializeCrossRoleSubscriptions } = await import("@/lib/ai-employee-event-bus")
    initializeCrossRoleSubscriptions()
  } catch {}
  try {
    const { initializeR4EventSubscriptions } = await import("@/lib/r4-inventory/event-subscriptions")
    initializeR4EventSubscriptions()
  } catch {}

  let totals = {
    tenantsProcessed: 0,
    urgentReordersProposed: 0,
    grnProposalsCreated: 0,
    recallAlertsHandled: 0,
    bisExpiryAlertsHandled: 0,
    errors: 0,
  }
  const tenantResults: any[] = []

  for (const tenant of tenants) {
    const result: any = { tenantId: tenant.id, tenantName: tenant.name }
    try {
      // 2. Urgent stock check (daysToOut < 3)
      try {
        const { getStockLevels } = await import("@/lib/r4-inventory/vertical-dispatchers")
        const stockLevels = await getStockLevels(tenant.id, tenant.businessType)
        const urgentItems = stockLevels.filter(
          (s) => s.daysToOut !== null && s.daysToOut < 3 && !s.isLow, // not already low stock (avoid double-proposal)
        )

        for (const item of urgentItems) {
          // Check no pending PO
          const pendingPO = await (db as any).purchaseOrder?.findFirst({
            where: {
              tenantId: tenant.id,
              status: { in: ["draft", "sent", "partially_received"] },
              items: { contains: item.productId },
            },
          }).catch(() => null)

          if (pendingPO) continue // pending PO exists — skip

          // Generate urgent reorder proposal
          try {
            const { generateReorderProposal } = await import("@/lib/r4-inventory/reorder-proposal-generator")
            const { buildInventoryContext } = await import("@/lib/r4-inventory/inventory-context-builder")
            const ctx = await buildInventoryContext(tenant.id)
            await generateReorderProposal(tenant.id, {
              type: "stock_out_imminent",
              severity: "high",
              title: `Urgent Reorder (stock-check): ${item.productName}`,
              description: `Stock-out in ${Math.ceil(item.daysToOut!)} days. Reorder urgently.`,
              actionType: "reorder",
              actionData: {
                productId: item.productId,
                productType: item.productType,
                productName: item.productName,
                currentStock: item.quantity,
                suggestedQty: item.reorderLevel * 2,
                daysToOut: item.daysToOut,
              },
              estimatedReach: 1,
              estimatedRevenue: 0,
              estimatedCost: 0,
            }, ctx)
            totals.urgentReordersProposed++
          } catch {}
        }
        result.urgentItems = urgentItems.length
      } catch {}

      // 3. Active PO delivery status check
      try {
        const sentPOs = await (db as any).purchaseOrder?.findMany({
          where: {
            tenantId: tenant.id,
            status: "sent",
            expectedDate: { lte: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000) },
          },
          select: { id: true },
          take: 20,
        }).catch(() => [])

        for (const po of (sentPOs as any[]) || []) {
          // Check if a GRN proposal already exists for this PO
          const existingGrn = await db.aiActionProposal.findFirst({
            where: {
              tenantId: tenant.id, roleId: "R4", proposalType: "grn",
              actionData: { contains: po.id },
            },
          }).catch(() => null)

          if (existingGrn) continue // GRN proposal already exists

          // Create a GRN proposal
          try {
            const { generateGrnProposal } = await import("@/lib/r4-inventory/grn-executor")
            await generateGrnProposal(tenant.id, po.id)
            totals.grnProposalsCreated++
          } catch {}
        }
        result.sentPOsChecked = (sentPOs as any[])?.length || 0
      } catch {}

      // 4. Recall alert check (electronics only)
      try {
        if (tenant.businessType === "electronics") {
          const recalledProducts = await (db as any).elecProduct?.findMany({
            where: { tenantId: tenant.id, recallAlert: true, isAvailable: true },
            select: { id: true, name: true },
            take: 20,
          }).catch(() => [])

          for (const product of (recalledProducts as any[]) || []) {
            // Check no existing return_to_supplier proposal
            const existing = await db.aiActionProposal.findFirst({
              where: {
                tenantId: tenant.id, roleId: "R4", proposalType: "return_to_supplier",
                actionData: { contains: product.id },
              },
            }).catch(() => null)

            if (existing) continue

            try {
              const { quarantineRecallAlert } = await import("@/lib/r4-inventory/electronics-extensions")
              await quarantineRecallAlert(tenant.id, product.id)
              totals.recallAlertsHandled++
            } catch {}
          }
          result.recalledProducts = (recalledProducts as any[])?.length || 0
        }
      } catch {}

      // 5. BIS cert expiry check (electronics only, ≤7 days urgency)
      try {
        if (tenant.businessType === "electronics") {
          const sevenDaysFromNow = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
          const expiringBIS = await (db as any).elecProduct?.findMany({
            where: {
              tenantId: tenant.id,
              bisCertExpiry: { lte: sevenDaysFromNow, gte: new Date() },
            },
            select: { id: true },
            take: 20,
          }).catch(() => [])

          for (const product of (expiringBIS as any[]) || []) {
            // Check no existing bis_expiry / compliance_alert proposal
            const existing = await db.aiActionProposal.findFirst({
              where: {
                tenantId: tenant.id, roleId: "R4",
                proposalType: { in: ["compliance_alert", "insight"] },
                actionData: { contains: product.id },
              },
            }).catch(() => null)

            if (existing) continue

            try {
              const { generateBisExpiryAlert } = await import("@/lib/r4-inventory/electronics-extensions")
              await generateBisExpiryAlert(tenant.id, product.id)
              totals.bisExpiryAlertsHandled++
            } catch {}
          }
          result.expiringBIS = (expiringBIS as any[])?.length || 0
        }
      } catch {}

      totals.tenantsProcessed++
    } catch (err: any) {
      result.error = err?.message || String(err)
      console.error(`[cron/r4-stock-check] tenant ${tenant.id} failed:`, err?.message || err)
      totals.errors++
    }
    tenantResults.push(result)
  }

  return NextResponse.json({ ok: true, ...totals, tenantResults })
}

export async function GET(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R4_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R4_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}

export async function POST(req: NextRequest) {
  const secret = req.nextUrl.searchParams.get("secret")
  const expected = process.env.R4_CRON_SECRET
  if (!expected) return NextResponse.json({ error: "R4_CRON_SECRET env var not set" }, { status: 401 })
  if (secret !== expected) return NextResponse.json({ error: "Unauthorized — invalid ?secret=" }, { status: 401 })
  return runCron()
}
