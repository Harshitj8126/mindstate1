// tests/r4-phase-4.test.ts
//
// R4 Inventory Manager — Phase 4 Tests.
// Tests the slow-stock handler, expiry clearance handler, festival prebuy handler,
// overstock handler, every-15-min stock-check cron, + the approval-workflow R4 dispatch.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  handleSlowStockOpportunity,
  executeApprovedSlowStockDiscountProposal,
} from "../src/lib/r4-inventory/slow-stock-handler"
import {
  handleExpiryClearanceOpportunity,
  executeApprovedExpiryClearanceProposal,
} from "../src/lib/r4-inventory/expiry-clearance-handler"
import {
  handleFestivalPrebuyOpportunity,
  executeApprovedFestivalPrebuyProposal,
} from "../src/lib/r4-inventory/festival-prebuy-handler"
import {
  handleOverstockOpportunity,
  executeApprovedOverstockClearanceProposal,
} from "../src/lib/r4-inventory/overstock-handler"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant(opts: { businessType?: string } = {}) {
  const tenant = await db.tenant.create({
    data: {
      name: `R4 P4 Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: opts.businessType ?? "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r4-p4-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`, name: "R4 P4 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R4 P4 Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.create({
    data: { tenantId: tenant.id, roleId: "R4", roleName: "Inventory Manager", isActive: true, autonomyTier: 2, monthlyFee: 999 },
  })
  await db.r4InventoryPreferences.create({ data: { tenantId: tenant.id } }).catch(() => {})
  return { tenant, user, chatbot }
}

async function cleanup(tenantId: string, userId: string, chatbotId?: string) {
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r4InventoryPreferences.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r4InventoryPerformance.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r4StockForecast.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).restInventory?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).salonProduct?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).elecProduct?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).purchaseOrder?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.goodsReceivedNote.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.counter.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R4 Inventory Manager Phase 4 Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ─── 1. handleSlowStockOpportunity creates a proposal with the right discount ──
    console.log("1. handleSlowStockOpportunity creates a slow_stock_discount proposal with the right discount...")
    {
      const { tenant: t1, user: u1, chatbot: c1 } = await seedTenant()
      try {
        // 90-day slow-moving (25% discount)
        const proposalId = await handleSlowStockOpportunity(t1.id, {
          type: "slow_moving", severity: "low", title: "Slow Test", description: "Test",
          actionType: "slow_stock_discount",
          actionData: {
            productId: "test-1", productType: "inventory_item", productName: "Slow Sugar",
            currentStock: 50, unitCost: 40, unitPrice: 50,
            lastSoldAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString(),
          },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        assert(proposalId !== null, `proposal created (got: ${proposalId})`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "slow_stock_discount", `proposalType is "slow_stock_discount"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.discount === 25, `discount is 25% (90-180d) (got: ${actionData.discount})`)
        }
      } finally {
        await cleanup(t1.id, u1.id, c1.id)
      }
    }
    console.log()

    // ─── 2. handleSlowStockOpportunity skips restaurant ──
    console.log("2. handleSlowStockOpportunity skips restaurant (Do Not #2)...")
    {
      const { tenant: t2, user: u2, chatbot: c2 } = await seedTenant({ businessType: "restaurant" })
      try {
        const result = await handleSlowStockOpportunity(t2.id, {
          type: "slow_moving", severity: "low", title: "Rest Slow", description: "Test",
          actionType: "slow_stock_discount",
          actionData: { productId: "rest-1", productType: "rest_inventory", productName: "Old Rice", currentStock: 50, lastSoldAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString() },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        assert(result === null, `returns null for restaurant (Do Not #2)`)
      } finally {
        await cleanup(t2.id, u2.id, c2.id)
      }
    }
    console.log()

    // ─── 3. executeApprovedSlowStockDiscountProposal creates R5 broadcast proposal ──
    console.log("3. executeApprovedSlowStockDiscountProposal delegates to R5...")
    {
      const { tenant: t3, user: u3, chatbot: c3 } = await seedTenant()
      try {
        const proposalId = await handleSlowStockOpportunity(t3.id, {
          type: "slow_moving", severity: "low", title: "Exec Test", description: "Test",
          actionType: "slow_stock_discount",
          actionData: { productId: "exec-1", productType: "inventory_item", productName: "Exec Sugar", currentStock: 50, unitCost: 40, unitPrice: 50, lastSoldAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000).toISOString() },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        if (proposalId) {
          await db.aiActionProposal.update({ where: { id: proposalId }, data: { status: "approved" } })
          const result = await executeApprovedSlowStockDiscountProposal(t3.id, proposalId)
          assert(result.broadcastProposalId !== undefined, `R5 broadcast proposal created`)
          if (result.broadcastProposalId) {
            const r5Proposal = await db.aiActionProposal.findUnique({ where: { id: result.broadcastProposalId } })
            assert(r5Proposal?.roleId === "R5", `R5 proposal roleId is "R5"`)
            assert(r5Proposal?.proposalType === "broadcast", `R5 proposal proposalType is "broadcast"`)
            assert(r5Proposal?.status === "pending", `R5 proposal status is "pending" (Do Not #1)`)
          }
          // Verify R4 proposal is executed
          const r4Proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(r4Proposal?.status === "executed", `R4 proposal status is "executed"`)
          const execResult = JSON.parse(r4Proposal?.executionResultJson || "{}")
          assert(execResult.delegatedToR5 === true, `executionResultJson has delegatedToR5=true`)
        }
      } finally {
        await cleanup(t3.id, u3.id, c3.id)
      }
    }
    console.log()

    // ─── 4. handleExpiryClearanceOpportunity creates a proposal with the right discount ──
    console.log("4. handleExpiryClearanceOpportunity creates an expiry_clearance proposal...")
    {
      const { tenant: t4, user: u4, chatbot: c4 } = await seedTenant()
      try {
        // ≤7 days (40% discount)
        const proposalId = await handleExpiryClearanceOpportunity(t4.id, {
          type: "expiry_alert", severity: "high", title: "Expiry Test", description: "Test",
          actionType: "expiry_clearance",
          actionData: { productId: "exp-1", productType: "inventory_item", productName: "Expiring Milk", currentStock: 20, unitCost: 30, unitPrice: 60, daysToExpiry: 5, expiryDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000).toISOString() },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        assert(proposalId !== null, `expiry_clearance proposal created`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "expiry_clearance", `proposalType is "expiry_clearance"`)
          assert(proposal?.priority === "high", `priority is "high" (≤7d) (got: ${proposal?.priority})`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.discount === 40, `discount is 40% (≤7d) (got: ${actionData.discount})`)
        }
      } finally {
        await cleanup(t4.id, u4.id, c4.id)
      }
    }
    console.log()

    // ─── 5. executeApprovedExpiryClearanceProposal delegates to R5 ──
    console.log("5. executeApprovedExpiryClearanceProposal delegates to R5...")
    {
      const { tenant: t5, user: u5, chatbot: c5 } = await seedTenant()
      try {
        const proposalId = await handleExpiryClearanceOpportunity(t5.id, {
          type: "expiry_alert", severity: "high", title: "Exec Expiry", description: "Test",
          actionType: "expiry_clearance",
          actionData: { productId: "exec-exp-1", productType: "inventory_item", productName: "Exec Milk", currentStock: 20, unitCost: 30, unitPrice: 60, daysToExpiry: 5 },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        if (proposalId) {
          await db.aiActionProposal.update({ where: { id: proposalId }, data: { status: "approved" } })
          const result = await executeApprovedExpiryClearanceProposal(t5.id, proposalId)
          assert(result.broadcastProposalId !== undefined, `R5 broadcast proposal created`)
          if (result.broadcastProposalId) {
            const r5Proposal = await db.aiActionProposal.findUnique({ where: { id: result.broadcastProposalId } })
            assert(r5Proposal?.roleId === "R5", `R5 proposal roleId is "R5"`)
            const r5Data = JSON.parse(r5Proposal?.actionData || "{}")
            assert(r5Data.opportunityType === "slow_stock", `R5 opportunityType is "slow_stock"`)
          }
        }
      } finally {
        await cleanup(t5.id, u5.id, c5.id)
      }
    }
    console.log()

    // ─── 6. handleFestivalPrebuyOpportunity groups products by supplier ──
    console.log("6. handleFestivalPrebuyOpportunity groups products by supplier...")
    {
      const { tenant: t6, user: u6, chatbot: c6 } = await seedTenant()
      try {
        const supplier = await db.supplier.create({ data: { tenantId: t6.id, businessName: "Fest Supplier", status: "active", creditPeriod: 7 } })
        const ctx = await (await import("../src/lib/r4-inventory/inventory-context-builder")).buildInventoryContext(t6.id)
        const opps = [
          { type: "festival_prebuy" as const, severity: "medium" as const, title: "Fest 1", description: "Test", actionType: "reorder" as const, actionData: { productId: "p1", productType: "inventory_item", productName: "Sugar", currentStock: 5, suggestedQty: 50, supplierId: supplier.id, supplierName: "Fest Supplier", unitCost: 40, festivalName: "Diwali" }, estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0 },
          { type: "festival_prebuy" as const, severity: "medium" as const, title: "Fest 2", description: "Test", actionType: "reorder" as const, actionData: { productId: "p2", productType: "inventory_item", productName: "Sweets", currentStock: 3, suggestedQty: 30, supplierId: supplier.id, supplierName: "Fest Supplier", unitCost: 80, festivalName: "Diwali" }, estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0 },
        ]
        const proposalIds = await handleFestivalPrebuyOpportunity(t6.id, opps, ctx)
        assert(proposalIds.length === 1, `1 proposal created (grouped by supplier) (got: ${proposalIds.length})`)
        if (proposalIds.length > 0) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalIds[0] } })
          assert(proposal?.proposalType === "festival_prebuy", `proposalType is "festival_prebuy"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.items?.length === 2, `items array has 2 products (got: ${actionData.items?.length})`)
          assert(actionData.festivalName === "Diwali", `festivalName is "Diwali"`)
          assert(actionData.supplierId === supplier.id, `supplierId is correct`)
        }
      } finally {
        await cleanup(t6.id, u6.id, c6.id)
      }
    }
    console.log()

    // ─── 7. handleOverstockOpportunity creates an overstock_clearance proposal ──
    console.log("7. handleOverstockOpportunity creates an overstock_clearance proposal...")
    {
      const { tenant: t7, user: u7, chatbot: c7 } = await seedTenant()
      try {
        const proposalId = await handleOverstockOpportunity(t7.id, {
          type: "overstock", severity: "low", title: "Overstock Test", description: "Test",
          actionType: "overstock_clearance",
          actionData: { productId: "over-1", productType: "inventory_item", productName: "Overstock Sugar", currentStock: 200, unitCost: 40, unitPrice: 50, lastSoldAt: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString() },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        assert(proposalId !== null, `overstock_clearance proposal created`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "overstock_clearance", `proposalType is "overstock_clearance"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.discount === 50, `discount is 50% (>90d) (got: ${actionData.discount})`)
        }
      } finally {
        await cleanup(t7.id, u7.id, c7.id)
      }
    }
    console.log()

    // ─── 8. executeApprovedOverstockClearanceProposal delegates to R5 ──
    console.log("8. executeApprovedOverstockClearanceProposal delegates to R5...")
    {
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant()
      try {
        const proposalId = await handleOverstockOpportunity(t8.id, {
          type: "overstock", severity: "low", title: "Exec Overstock", description: "Test",
          actionType: "overstock_clearance",
          actionData: { productId: "exec-over-1", productType: "inventory_item", productName: "Exec Overstock", currentStock: 200, unitCost: 40, unitPrice: 50, lastSoldAt: new Date(Date.now() - 120 * 24 * 60 * 60 * 1000).toISOString() },
          estimatedReach: 1, estimatedRevenue: 0, estimatedCost: 0,
        })
        if (proposalId) {
          await db.aiActionProposal.update({ where: { id: proposalId }, data: { status: "approved" } })
          const result = await executeApprovedOverstockClearanceProposal(t8.id, proposalId)
          assert(result.broadcastProposalId !== undefined, `R5 broadcast proposal created`)
          // Verify R4 proposal is executed
          const r4Proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(r4Proposal?.status === "executed", `R4 proposal status is "executed"`)
        }
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // ─── 9. Every-15-min stock-check cron code-reading ──
    console.log("9. Every-15-min stock-check cron wiring (code-reading)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r4-stock-check/route.ts", "utf-8")
      assert(code.includes("daysToOut < 3"), `cron checks daysToOut < 3 for urgent reorders`)
      assert(code.includes("generateReorderProposal"), `cron calls generateReorderProposal for urgent items`)
      assert(code.includes("generateGrnProposal"), `cron calls generateGrnProposal for POs due today/tomorrow`)
      assert(code.includes("quarantineRecallAlert"), `cron calls quarantineRecallAlert for recall alerts`)
      assert(code.includes("generateBisExpiryAlert"), `cron calls generateBisExpiryAlert for BIS expiry`)
      assert(code.includes("initializeR4EventSubscriptions"), `cron calls initializeR4EventSubscriptions`)
      assert(code.includes("initializeCrossRoleSubscriptions"), `cron calls initializeCrossRoleSubscriptions`)
      assert(code.includes("R4_CRON_SECRET"), `cron uses R4_CRON_SECRET`)
    }
    console.log()

    // ─── 10. approval-workflow R4 Phase 4 dispatch ──
    console.log("10. approval-workflow routeExecution dispatches R4 Phase 4 proposal types...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/approval-workflow.ts", "utf-8")
      assert(code.includes("executeR4SlowStockDiscountProposal"), `dispatches to executeR4SlowStockDiscountProposal`)
      assert(code.includes("executeR4ExpiryClearanceProposal"), `dispatches to executeR4ExpiryClearanceProposal`)
      assert(code.includes("executeR4OverstockClearanceProposal"), `dispatches to executeR4OverstockClearanceProposal`)
      assert(code.includes("executeR4FestivalPrebuyProposal"), `dispatches to executeR4FestivalPrebuyProposal`)
      assert(code.includes("executeR4ReturnToSupplierProposal"), `dispatches to executeR4ReturnToSupplierProposal`)
      // Verify no more Phase 4 stubs
      assert(!code.includes("Phase 4 will implement"), `no more Phase 4 stubs`)
      assert(!code.includes("Phase 3 will implement"), `no more Phase 3 stubs`)
    }
    console.log()

    // ─── 11. All source files exist + exports ──
    console.log("11. All source files exist + exports...")
    {
      const files = [
        "src/lib/r4-inventory/slow-stock-handler.ts",
        "src/lib/r4-inventory/expiry-clearance-handler.ts",
        "src/lib/r4-inventory/festival-prebuy-handler.ts",
        "src/lib/r4-inventory/overstock-handler.ts",
        "src/app/api/v1/cron/r4-stock-check/route.ts",
      ]
      for (const f of files) {
        assert(fs.existsSync(`/home/z/my-project/${f}`), `${f} exists`)
      }

      const ssCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/slow-stock-handler.ts", "utf-8")
      assert(ssCode.includes("export async function handleSlowStockOpportunity"), `handleSlowStockOpportunity is exported`)
      assert(ssCode.includes("export async function executeApprovedSlowStockDiscountProposal"), `executeApprovedSlowStockDiscountProposal is exported`)

      const ecCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/expiry-clearance-handler.ts", "utf-8")
      assert(ecCode.includes("export async function handleExpiryClearanceOpportunity"), `handleExpiryClearanceOpportunity is exported`)
      assert(ecCode.includes("export async function executeApprovedExpiryClearanceProposal"), `executeApprovedExpiryClearanceProposal is exported`)

      const fpCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/festival-prebuy-handler.ts", "utf-8")
      assert(fpCode.includes("export async function handleFestivalPrebuyOpportunity"), `handleFestivalPrebuyOpportunity is exported`)
      assert(fpCode.includes("export async function executeApprovedFestivalPrebuyProposal"), `executeApprovedFestivalPrebuyProposal is exported`)

      const osCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/overstock-handler.ts", "utf-8")
      assert(osCode.includes("export async function handleOverstockOpportunity"), `handleOverstockOpportunity is exported`)
      assert(osCode.includes("export async function executeApprovedOverstockClearanceProposal"), `executeApprovedOverstockClearanceProposal is exported`)
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R4 Phase 4 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
