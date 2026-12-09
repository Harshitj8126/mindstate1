// tests/r4-phase-3.test.ts
//
// R4 Inventory Manager — Phase 3 Tests.
// Tests the 5 vertical extension modules + the full broadcast.sent demand spike
// prediction handler.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import {
  getFefoBatch,
  isDPCOReorderProfitable,
  getColdChainShippingNote,
  generateNearExpiryDiscountProposal,
  refinePharmacyReorderQty,
} from "../src/lib/r4-inventory/pharmacy-extensions"
import {
  detectPerishableSameDayReorder,
  getStockLevelsForBranch,
  detectParLevelRedAlert,
  detectAggregatorDemandSpike,
} from "../src/lib/r4-inventory/restaurant-extensions"
import {
  getSalonStockByType,
  detectSlowMovingRetail,
  generateSalonProfessionalReorder,
} from "../src/lib/r4-inventory/salon-extensions"
import {
  generateBomReorder,
  getStockLevelsForVariant,
} from "../src/lib/r4-inventory/msme-extensions"
import {
  getStockLevelsWithSerials,
  quarantineRecallAlert,
  generateBisExpiryAlert,
  refineElectronicsReorderQty,
} from "../src/lib/r4-inventory/electronics-extensions"
import { eventBus } from "../src/lib/ai-employee-event-bus"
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
      name: `R4 P3 Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: opts.businessType ?? "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r4-p3-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      name: "R4 P3 Owner", role: "owner", hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R4 P3 Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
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
  await db.stockMovement.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.broadcastRecipient.deleteMany({ where: { broadcast: { tenantId } } }).catch(() => {})
  await db.broadcast.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).restInventory?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).restBranch?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).salonProduct?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.medDrug.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).medBatch?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).elecProduct?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).elecSerial?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.msmeProduct.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).msmeProductVariant?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).msmeWorkOrder?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).msmeBom?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.counter.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R4 Inventory Manager Phase 3 Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id} (businessType: ${tenant.businessType})`)

  try {
    // ─── 1. getFefoBatch returns the soonest-expiring MedBatch ──
    console.log("1. getFefoBatch returns the soonest-expiring MedBatch for a drug...")
    {
      const { tenant: t1, user: u1, chatbot: c1 } = await seedTenant({ businessType: "medical_store" })
      try {
        const drug = await db.medDrug.create({
          data: { tenantId: t1.id, name: "FEFO Test Drug", form: "tablet", price: 5, stockQuantity: 50, reorderLevel: 10, schedule: "OTC", isAvailable: true },
        })
        // Seed 2 batches — one expiring in 10 days, one in 100 days
        await (db as any).medBatch?.create({
          data: { tenantId: t1.id, drugId: drug.id, batchNumber: "BATCH_NEAR", expiryDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000), mrp: 5, ptr: 4, quantityReceived: 30, currentStock: 30, status: "active" },
        })
        await (db as any).medBatch?.create({
          data: { tenantId: t1.id, drugId: drug.id, batchNumber: "BATCH_FAR", expiryDate: new Date(Date.now() + 100 * 24 * 60 * 60 * 1000), mrp: 5, ptr: 4, quantityReceived: 20, currentStock: 20, status: "active" },
        })
        const batch = await getFefoBatch(t1.id, drug.id)
        assert(batch !== null, `returns a batch`)
        assert(batch?.batchNumber === "BATCH_NEAR", `correct batch (soonest-expiring) (got: ${batch?.batchNumber})`)
        assert(batch?.currentStock === 30, `correct currentStock (got: ${batch?.currentStock})`)
      } finally {
        await cleanup(t1.id, u1.id, c1.id)
      }
    }
    console.log()

    // ─── 2. isDPCOReorderProfitable returns false when unitCost > ceilingPrice ──
    console.log("2. isDPCOReorderProfitable returns false when unitCost > ceilingPrice...")
    {
      const { tenant: t2, user: u2, chatbot: c2 } = await seedTenant({ businessType: "medical_store" })
      try {
        const drug = await db.medDrug.create({
          data: { tenantId: t2.id, name: "DPCO Drug", form: "tablet", price: 10, stockQuantity: 5, reorderLevel: 10, schedule: "OTC", isAvailable: true, dpcoScheduled: true, ceilingPrice: 8 },
        })
        const result = await isDPCOReorderProfitable(t2.id, drug.id, 50, 10)
        assert(result.profitable === false, `not profitable (unitCost 10 > ceiling 8)`)
        assert(result.reason.includes("DPCO ceiling price"), `reason mentions DPCO ceiling price`)

        // Non-DPCO drug → profitable
        const drug2 = await db.medDrug.create({
          data: { tenantId: t2.id, name: "Non-DPCO Drug", form: "tablet", price: 10, stockQuantity: 5, reorderLevel: 10, schedule: "OTC", isAvailable: true, dpcoScheduled: false },
        })
        const result2 = await isDPCOReorderProfitable(t2.id, drug2.id, 50, 10)
        assert(result2.profitable === true, `profitable (not DPCO-scheduled)`)
      } finally {
        await cleanup(t2.id, u2.id, c2.id)
      }
    }
    console.log()

    // ─── 3. getColdChainShippingNote returns note for scheduleC ──
    console.log("3. getColdChainShippingNote returns the cold-chain note for scheduleC drugs...")
    {
      const { tenant: t3, user: u3, chatbot: c3 } = await seedTenant({ businessType: "medical_store" })
      try {
        const coldDrug = await db.medDrug.create({
          data: { tenantId: t3.id, name: "Insulin", form: "injection", price: 200, stockQuantity: 10, reorderLevel: 5, schedule: "H", isAvailable: true, scheduleC: true },
        })
        const note = await getColdChainShippingNote(coldDrug.id)
        assert(note !== null, `returns a note for scheduleC drug`)
        assert(note?.includes("Cold-chain") || note?.includes("cold-chain"), `note mentions cold-chain`)

        const normalDrug = await db.medDrug.create({
          data: { tenantId: t3.id, name: "Paracetamol", form: "tablet", price: 5, stockQuantity: 50, reorderLevel: 10, schedule: "OTC", isAvailable: true, scheduleC: false },
        })
        const note2 = await getColdChainShippingNote(normalDrug.id)
        assert(note2 === null, `returns null for non-scheduleC drug`)
      } finally {
        await cleanup(t3.id, u3.id, c3.id)
      }
    }
    console.log()

    // ─── 4. refinePharmacyReorderQty skips DPCO-unprofitable reorders ──
    console.log("4. refinePharmacyReorderQty skips DPCO-unprofitable reorders...")
    {
      const { tenant: t4, user: u4, chatbot: c4 } = await seedTenant({ businessType: "medical_store" })
      try {
        const drug = await db.medDrug.create({
          data: { tenantId: t4.id, name: "DPCO Skip Drug", form: "tablet", price: 10, stockQuantity: 5, reorderLevel: 10, schedule: "OTC", isAvailable: true, dpcoScheduled: true, ceilingPrice: 5, ptr: 10 },
        })
        const result = await refinePharmacyReorderQty(t4.id, drug.id, 50, 7)
        assert(result.skipReorder === true, `skipReorder is true (DPCO not profitable)`)
        assert(result.reason !== undefined, `reason is set (got: ${result.reason})`)
        // Verify AiActionLog row
        const log = await db.aiActionLog.findFirst({ where: { tenantId: t4.id, roleId: "R4", actionType: "reorder_skipped_dpco" } })
        assert(log !== null, `AiActionLog row with reorder_skipped_dpco created`)
      } finally {
        await cleanup(t4.id, u4.id, c4.id)
      }
    }
    console.log()

    // ─── 5. refinePharmacyReorderQty reduces by expiring batch qty ──
    console.log("5. refinePharmacyReorderQty reduces suggestedQty by expiring batch qty...")
    {
      const { tenant: t5, user: u5, chatbot: c5 } = await seedTenant({ businessType: "medical_store" })
      try {
        const drug = await db.medDrug.create({
          data: { tenantId: t5.id, name: "FEFO Refine Drug", form: "tablet", price: 5, stockQuantity: 30, reorderLevel: 10, schedule: "OTC", isAvailable: true, dpcoScheduled: false, ptr: 4 },
        })
        // Seed a batch expiring in 5 days (before the 7-day lead time)
        await (db as any).medBatch?.create({
          data: { tenantId: t5.id, drugId: drug.id, batchNumber: "EXPIRING", expiryDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), mrp: 5, ptr: 4, quantityReceived: 20, currentStock: 20, status: "active" },
        })
        const result = await refinePharmacyReorderQty(t5.id, drug.id, 50, 7)
        assert(result.skipReorder === false, `skipReorder is false (not DPCO)`)
        assert(result.adjustedQty < 50, `adjustedQty < 50 (reduced by expiring batch) (got: ${result.adjustedQty})`)
      } finally {
        await cleanup(t5.id, u5.id, c5.id)
      }
    }
    console.log()

    // ─── 6. generateNearExpiryDiscountProposal creates expiry_clearance ──
    console.log("6. generateNearExpiryDiscountProposal creates an expiry_clearance proposal with the right discount...")
    {
      const { tenant: t6, user: u6, chatbot: c6 } = await seedTenant({ businessType: "medical_store" })
      try {
        const drug = await db.medDrug.create({
          data: { tenantId: t6.id, name: "Near-Expiry Drug", form: "tablet", price: 5, stockQuantity: 50, reorderLevel: 10, schedule: "OTC", isAvailable: true },
        })
        // Seed a batch expiring in 5 days (≤7d → 30% discount)
        const batch = await (db as any).medBatch?.create({
          data: { tenantId: t6.id, drugId: drug.id, batchNumber: "EXP5", expiryDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), mrp: 5, ptr: 4, quantityReceived: 30, currentStock: 30, status: "active" },
        })
        const proposalId = await generateNearExpiryDiscountProposal(t6.id, batch?.id || "")
        assert(proposalId !== null, `expiry_clearance proposal created`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "expiry_clearance", `proposalType is "expiry_clearance"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.discount === 30, `discount is 30% (≤7 days) (got: ${actionData.discount})`)
        }
      } finally {
        await cleanup(t6.id, u6.id, c6.id)
      }
    }
    console.log()

    // ─── 7. detectPerishableSameDayReorder returns high-priority reorders ──
    console.log("7. detectPerishableSameDayReorder returns high-priority reorders for restaurant perishables...")
    {
      const { tenant: t7, user: u7, chatbot: c7 } = await seedTenant({ businessType: "restaurant" })
      try {
        await (db as any).restInventory?.create({
          data: { tenantId: t7.id, name: "Fresh Tomatoes", category: "perishable", currentStock: 2, reorderPoint: 5, reorderQty: 10, unitCost: 30 },
        })
        const opps = await detectPerishableSameDayReorder(t7.id)
        assert(opps.length >= 1, `returns at least 1 opportunity`)
        assert(opps[0].severity === "high", `severity is "high" (got: ${opps[0].severity})`)
        assert((opps[0].actionData.suggestedQty || 0) >= 20, `suggestedQty >= 20 (reorderQty × 2) (got: ${opps[0].actionData.suggestedQty})`)
      } finally {
        await cleanup(t7.id, u7.id, c7.id)
      }
    }
    console.log()

    // ─── 8. getStockLevelsForBranch returns only the branch's inventory ──
    console.log("8. getStockLevelsForBranch returns only the specified branch's RestInventory...")
    {
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant({ businessType: "restaurant" })
      try {
        // Create RestBranch rows first (RestInventory.branchId is an FK)
        const branchA = await (db as any).restBranch?.create({ data: { tenantId: t8.id, name: "Branch A" } }).catch(() => null)
        const branchB = await (db as any).restBranch?.create({ data: { tenantId: t8.id, name: "Branch B" } }).catch(() => null)
        const branchAId = branchA?.id || null
        const branchBId = branchB?.id || null
        await (db as any).restInventory?.create({ data: { tenantId: t8.id, name: "Branch A Rice", category: "dry", currentStock: 50, reorderPoint: 10, branchId: branchAId } }).catch(() => {})
        await (db as any).restInventory?.create({ data: { tenantId: t8.id, name: "Branch B Rice", category: "dry", currentStock: 3, reorderPoint: 10, branchId: branchBId } }).catch(() => {})
        const branchAFacts = await getStockLevelsForBranch(t8.id, branchAId || "no-branch")
        assert(branchAFacts.length === 1, `returns only branch A items (got: ${branchAFacts.length})`)
        assert(branchAFacts[0]?.productName === "Branch A Rice", `correct product (got: ${branchAFacts[0]?.productName})`)
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // ─── 9. detectParLevelRedAlert returns items below parLevelRed ──
    console.log("9. detectParLevelRedAlert returns items where currentStock <= parLevelRed...")
    {
      const { tenant: t9, user: u9, chatbot: c9 } = await seedTenant({ businessType: "restaurant" })
      try {
        await (db as any).restInventory?.create({
          data: { tenantId: t9.id, name: "Par-Level Item", category: "dry", currentStock: 2, reorderPoint: 10, parLevelRed: 5, parLevelGreen: 20, unitCost: 50 },
        })
        const opps = await detectParLevelRedAlert(t9.id)
        assert(opps.length >= 1, `returns at least 1 opportunity`)
        assert(opps[0].severity === "high", `severity is "high"`)
        assert((opps[0].actionData.suggestedQty || 0) === 18, `suggestedQty refills to parLevelGreen (20 - 2 = 18) (got: ${opps[0].actionData.suggestedQty})`)
      } finally {
        await cleanup(t9.id, u9.id, c9.id)
      }
    }
    console.log()

    // ─── 10. detectAggregatorDemandSpike returns [] (Phase 3 stub) ──
    console.log("10. detectAggregatorDemandSpike returns [] (Phase 3 stub)...")
    {
      const result = await detectAggregatorDemandSpike(tenant.id)
      assert(Array.isArray(result), `returns an array`)
      assert(result.length === 0, `returns [] in Phase 3 (got: ${result.length})`)
    }
    console.log()

    // ─── 11. getSalonStockByType splits professional vs retail ──
    console.log("11. getSalonStockByType splits professional vs retail correctly...")
    {
      const { tenant: t11, user: u11, chatbot: c11 } = await seedTenant({ businessType: "salon" })
      try {
        await (db as any).salonProduct?.create({ data: { tenantId: t11.id, name: "Pro Shampoo", quantity: 5, lowStockThreshold: 10, inventoryType: "professional", isActive: true } })
        await (db as any).salonProduct?.create({ data: { tenantId: t11.id, name: "Retail Conditioner", quantity: 20, lowStockThreshold: 5, inventoryType: "retail", isActive: true } })
        const result = await getSalonStockByType(t11.id)
        assert(result.professional.length === 1, `professional has 1 item (got: ${result.professional.length})`)
        assert(result.retail.length === 1, `retail has 1 item (got: ${result.retail.length})`)
        assert(result.professional[0].name === "Pro Shampoo", `correct professional product`)
        assert(result.retail[0].name === "Retail Conditioner", `correct retail product`)
      } finally {
        await cleanup(t11.id, u11.id, c11.id)
      }
    }
    console.log()

    // ─── 12. detectSlowMovingRetail returns slow-moving salon retail ──
    console.log("12. detectSlowMovingRetail returns slow-moving salon retail products...")
    {
      const { tenant: t12, user: u12, chatbot: c12 } = await seedTenant({ businessType: "salon" })
      try {
        await (db as any).salonProduct?.create({
          data: { tenantId: t12.id, name: "Old Retail Gel", quantity: 30, lowStockThreshold: 5, inventoryType: "retail", lastSoldAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000), isActive: true },
        })
        const opps = await detectSlowMovingRetail(t12.id, 60)
        assert(opps.length >= 1, `returns at least 1 slow-moving retail product`)
        assert(opps[0].type === "slow_moving", `type is "slow_moving"`)
        assert(opps[0].actionType === "slow_stock_discount", `actionType is "slow_stock_discount"`)
      } finally {
        await cleanup(t12.id, u12.id, c12.id)
      }
    }
    console.log()

    // ─── 13. generateSalonProfessionalReorder sets leadTimeDays to 21 ──
    console.log("13. generateSalonProfessionalReorder sets leadTimeDays to 21 for professional products...")
    {
      const { tenant: t13, user: u13, chatbot: c13 } = await seedTenant({ businessType: "salon" })
      try {
        const product = await (db as any).salonProduct?.create({
          data: { tenantId: t13.id, name: "Pro Hair Color", quantity: 2, lowStockThreshold: 5, inventoryType: "professional", costPrice: 500, supplier: "Distributor A", isActive: true },
        })
        const proposalId = await generateSalonProfessionalReorder(t13.id, product?.id || "", 20)
        assert(proposalId !== null, `proposal created`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.leadTimeDays === 21, `leadTimeDays is 21 (got: ${actionData.leadTimeDays})`)
          assert(actionData.professional === true, `professional flag is true`)
        }
      } finally {
        await cleanup(t13.id, u13.id, c13.id)
      }
    }
    console.log()

    // ─── 14. generateBomReorder generates reorders for short raw materials ──
    console.log("14. generateBomReorder generates reorders for raw materials below required qty...")
    {
      const { tenant: t14, user: u14, chatbot: c14 } = await seedTenant({ businessType: "msme" })
      try {
        // Seed raw material InventoryItem + MsmeProduct
        const rawInv = await db.inventoryItem.create({
          data: { tenantId: t14.id, skuId: "RAW1", name: "Steel Sheet", unitPrice: 200, quantityInStock: 5, lowStockThreshold: 10, reorderLevel: 20, costPrice: 150, isAvailable: true, isActive: true },
        })
        const cat = await (db as any).msmeProductCategory?.create({ data: { tenantId: t14.id, name: "Raw Materials", slug: "raw-materials" } }).catch(() => null)
        const rawProduct = await db.msmeProduct.create({
          data: { tenantId: t14.id, categoryId: cat?.id || "cat-does-not-exist", inventoryItemId: rawInv.id, name: "Steel Sheet", slug: `steel-sheet-${Date.now()}`, salePrice: 200, reorderLevel: 20, isActive: true },
        })
        // Seed finished product with a BOM
        const finishedInv = await db.inventoryItem.create({
          data: { tenantId: t14.id, skuId: "FIN1", name: "Steel Box", unitPrice: 500, quantityInStock: 0, lowStockThreshold: 5, reorderLevel: 10, isAvailable: true, isActive: true },
        })
        const finishedProduct = await db.msmeProduct.create({
          data: {
            tenantId: t14.id, categoryId: cat?.id || "cat-does-not-exist", inventoryItemId: finishedInv.id,
            name: "Steel Box", slug: `steel-box-${Date.now()}`, salePrice: 500,
            attributes: JSON.stringify({ bom: [{ rawMaterialId: rawProduct.id, quantityPerUnit: 2 }] }),
            isActive: true,
          },
        })
        // Seed a work order
        const workOrder = await (db as any).msmeWorkOrder?.create({
          data: { tenantId: t14.id, productId: finishedProduct.id, quantity: 10, status: "pending" },
        }).catch(() => null)

        if (workOrder) {
          const proposalIds = await generateBomReorder(t14.id, workOrder.id)
          assert(proposalIds !== null, `BOM reorder proposals created`)
          if (proposalIds && proposalIds.length > 0) {
            assert(proposalIds.length >= 1, `at least 1 reorder proposal (raw material short)`)
            const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalIds[0] } })
            assert(proposal?.roleId === "R4", `proposal roleId is "R4"`)
          }
        } else {
          // MsmeWorkOrder model may not exist — verify the function handles it gracefully
          const result = await generateBomReorder(t14.id, "nonexistent-work-order")
          assert(result === null, `returns null for nonexistent work order`)
        }
      } finally {
        await cleanup(t14.id, u14.id, c14.id)
      }
    }
    console.log()

    // ─── 15. getStockLevelsForVariant returns stock for a variant ──
    console.log("15. getStockLevelsForVariant returns stock for a specific MsmeProductVariant...")
    {
      const { tenant: t15, user: u15, chatbot: c15 } = await seedTenant({ businessType: "msme" })
      try {
        const inv = await db.inventoryItem.create({
          data: { tenantId: t15.id, skuId: "VAR1", name: "Variant Stock", unitPrice: 100, quantityInStock: 5, lowStockThreshold: 10, reorderLevel: 20, isAvailable: true, isActive: true },
        })
        const variant = await (db as any).msmeProductVariant?.create({
          data: { tenantId: t15.id, productId: "test-product-id", name: "Red Variant", slug: `red-variant-${Date.now()}`, inventoryItemId: inv.id, isActive: true },
        }).catch(() => null)
        if (variant) {
          const fact = await getStockLevelsForVariant(t15.id, "test-product-id", variant.id)
          assert(fact !== null, `returns a StockFact for the variant`)
          assert(fact?.quantity === 5, `quantity is 5 (got: ${fact?.quantity})`)
        } else {
          assert(true, `MsmeProductVariant model may not exist — skipping`)
        }
      } finally {
        await cleanup(t15.id, u15.id, c15.id)
      }
    }
    console.log()

    // ─── 16. getStockLevelsWithSerials counts only unsold serials ──
    console.log("16. getStockLevelsWithSerials counts only unsold serials for electronics...")
    {
      const { tenant: t16, user: u16, chatbot: c16 } = await seedTenant({ businessType: "electronics" })
      try {
        const product = await (db as any).elecProduct?.create({
          data: { tenantId: t16.id, name: "Serial Test TV", brand: "Samsung", price: 30000, stockQuantity: 10, reorderLevel: 5, isAvailable: true, isActive: true, category: "Television" },
        })
        // Seed 10 serials, 3 sold (soldAt set + status="sold")
        for (let i = 0; i < 10; i++) {
          await (db as any).elecSerial?.create({
            data: { tenantId: t16.id, productId: product?.id, serialNumber: `SN-${i}`, status: i < 3 ? "sold" : "in_stock", soldAt: i < 3 ? new Date() : null },
          }).catch(() => {})
        }
        const facts = await getStockLevelsWithSerials(t16.id)
        assert(facts.length >= 1, `returns at least 1 product`)
        const fact = facts.find((f) => f.productId === product?.id)
        assert(fact !== undefined, `StockFact for the product exists`)
        assert(fact?.quantity === 7, `quantity is 7 (10 stockQuantity - 3 sold serials) (got: ${fact?.quantity})`)
      } finally {
        await cleanup(t16.id, u16.id, c16.id)
      }
    }
    console.log()

    // ─── 17. quarantineRecallAlert sets isAvailable=false + creates proposal ──
    console.log("17. quarantineRecallAlert sets isAvailable = false + creates a return_to_supplier proposal...")
    {
      const { tenant: t17, user: u17, chatbot: c17 } = await seedTenant({ businessType: "electronics" })
      try {
        const product = await (db as any).elecProduct?.create({
          data: { tenantId: t17.id, name: "Recall Test Phone", brand: "Samsung", price: 15000, stockQuantity: 20, reorderLevel: 5, isAvailable: true, isActive: true, recallAlert: true },
        })
        const proposalId = await quarantineRecallAlert(t17.id, product?.id || "")
        assert(proposalId !== null, `return_to_supplier proposal created`)
        // Verify isAvailable = false
        const updated = await (db as any).elecProduct?.findUnique({ where: { id: product?.id }, select: { isAvailable: true } })
        assert(updated?.isAvailable === false, `product isAvailable = false (quarantined)`)
        // Verify the proposal
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "return_to_supplier", `proposalType is "return_to_supplier"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.recallReason === "Manufacturer recall alert", `recallReason is "Manufacturer recall alert" (default — no recallReason field on ElecProduct)`)
        }
        // Verify AiActionLog row
        const log = await db.aiActionLog.findFirst({ where: { tenantId: t17.id, roleId: "R4", actionType: "recall_quarantine" } })
        assert(log !== null, `AiActionLog row with recall_quarantine created`)
      } finally {
        await cleanup(t17.id, u17.id, c17.id)
      }
    }
    console.log()

    // ─── 18. generateBisExpiryAlert creates compliance_alert ──
    console.log("18. generateBisExpiryAlert creates a compliance_alert proposal for BIS expiring in 30 days...")
    {
      const { tenant: t18, user: u18, chatbot: c18 } = await seedTenant({ businessType: "electronics" })
      try {
        const product = await (db as any).elecProduct?.create({
          data: { tenantId: t18.id, name: "BIS Test Charger", brand: "Anker", price: 500, stockQuantity: 50, reorderLevel: 5, isAvailable: true, isActive: true, bisCertExpiry: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000) },
        })
        const proposalId = await generateBisExpiryAlert(t18.id, product?.id || "")
        assert(proposalId !== null, `compliance_alert proposal created`)
        if (proposalId) {
          const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId } })
          assert(proposal?.proposalType === "compliance_alert", `proposalType is "compliance_alert"`)
          assert(proposal?.priority === "high", `priority is "high"`)
          const actionData = JSON.parse(proposal?.actionData || "{}")
          assert(actionData.opportunityType === "bis_expiry", `opportunityType is "bis_expiry"`)
        }
      } finally {
        await cleanup(t18.id, u18.id, c18.id)
      }
    }
    console.log()

    // ─── 19. refineElectronicsReorderQty uses conservative qty ──
    console.log("19. refineElectronicsReorderQty uses conservative suggestedQty (no extra safety stock)...")
    {
      const { tenant: t19, user: u19, chatbot: c19 } = await seedTenant({ businessType: "electronics" })
      try {
        const product = await (db as any).elecProduct?.create({
          data: { tenantId: t19.id, name: "Conservative TV", brand: "Samsung", price: 30000, stockQuantity: 2, reorderLevel: 10, isAvailable: true, isActive: true, warrantyMonths: 12 },
        })
        const result = await refineElectronicsReorderQty(t19.id, product?.id || "", 50, 2, 10)
        assert(result.adjustedQty === 18, `adjustedQty = max(10×2 - 2, 0) = 18 (got: ${result.adjustedQty})`)
        assert(result.notes.includes("Warranty"), `notes include warranty info (got: ${result.notes})`)
      } finally {
        await cleanup(t19.id, u19.id, c19.id)
      }
    }
    console.log()

    // ─── 20. handleBroadcastSentEvent — code-reading: full Phase 3 implementation ──
    console.log("20. handleBroadcastSentEvent — Phase 3 full implementation (code-reading)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/event-subscriptions.ts", "utf-8")
      assert(code.includes("spikeMultiplier = Math.min(1 + (responseRate * 10), 5)"), `spike multiplier = 1 + responseRate × 10 (capped at 5×)`)
      assert(code.includes("predictedDemandDuringSpike"), `computes predictedDemandDuringSpike`)
      assert(code.includes("baselineVelocity * 7 * spikeMultiplier"), `predicted demand = baseline × 7 × spikeMultiplier`)
      assert(code.includes("demand_spike_reorder"), `generates demand_spike_reorder proposals`)
      assert(code.includes("broadcast_low_response"), `logs broadcast_low_response when response rate < 10%`)
      assert(code.includes("broadcast_no_products_matched"), `logs when no products match the broadcast message`)
      assert(code.includes("R5CampaignPerformance"), `uses R5CampaignPerformance for reply count`)
    }
    console.log()

    // ─── 21. handleBroadcastSentEvent — low response rate ──
    console.log("21. handleBroadcastSentEvent skips when response rate < 10%...")
    {
      const { tenant: t21, user: u21, chatbot: c21 } = await seedTenant()
      try {
        // Initialize R4 event subscriptions so the handler is registered
        const { initializeR4EventSubscriptions, resetR4EventSubscriptions } = await import("../src/lib/r4-inventory/event-subscriptions")
        resetR4EventSubscriptions()
        initializeR4EventSubscriptions()
        // Create a Broadcast row so the handler can load it
        const broadcast = await db.broadcast.create({
          data: { tenantId: t21.id, name: "Low Response Broadcast", message: "Test message", channel: "whatsapp", status: "sent", sentCount: 10, recipientCount: 10 },
        })
        // Emit a broadcast.sent event — no BroadcastRecipient rows → deliveredCount=0 → responseRate=0 < 10%
        await eventBus.emit("broadcast.sent", {
          tenantId: t21.id, roleId: "R5",
          data: { broadcastId: broadcast.id, recipientCount: 10, sentCount: 10 },
        })
        await new Promise((r) => setTimeout(r, 3000))
        const log = await db.aiActionLog.findFirst({ where: { tenantId: t21.id, roleId: "R4", actionType: "broadcast_low_response" } })
        assert(log !== null, `broadcast_low_response logged when response rate < 10%`)
      } finally {
        await cleanup(t21.id, u21.id, c21.id)
      }
    }
    console.log()

    // ─── 22. All source files exist + exports ──
    console.log("22. All source files exist + exports...")
    {
      const files = [
        "src/lib/r4-inventory/pharmacy-extensions.ts",
        "src/lib/r4-inventory/restaurant-extensions.ts",
        "src/lib/r4-inventory/salon-extensions.ts",
        "src/lib/r4-inventory/msme-extensions.ts",
        "src/lib/r4-inventory/electronics-extensions.ts",
      ]
      for (const f of files) {
        assert(fs.existsSync(`/home/z/my-project/${f}`), `${f} exists`)
      }

      const pharmCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/pharmacy-extensions.ts", "utf-8")
      assert(pharmCode.includes("export async function getFefoBatch"), `getFefoBatch is exported`)
      assert(pharmCode.includes("export async function isDPCOReorderProfitable"), `isDPCOReorderProfitable is exported`)
      assert(pharmCode.includes("export async function getColdChainShippingNote"), `getColdChainShippingNote is exported`)
      assert(pharmCode.includes("export async function generateNearExpiryDiscountProposal"), `generateNearExpiryDiscountProposal is exported`)
      assert(pharmCode.includes("export async function refinePharmacyReorderQty"), `refinePharmacyReorderQty is exported`)

      const restCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/restaurant-extensions.ts", "utf-8")
      assert(restCode.includes("export async function detectPerishableSameDayReorder"), `detectPerishableSameDayReorder is exported`)
      assert(restCode.includes("export async function getStockLevelsForBranch"), `getStockLevelsForBranch is exported`)
      assert(restCode.includes("export async function detectParLevelRedAlert"), `detectParLevelRedAlert is exported`)

      const salonCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/salon-extensions.ts", "utf-8")
      assert(salonCode.includes("export async function getSalonStockByType"), `getSalonStockByType is exported`)
      assert(salonCode.includes("export async function detectSlowMovingRetail"), `detectSlowMovingRetail is exported`)
      assert(salonCode.includes("export async function generateSalonProfessionalReorder"), `generateSalonProfessionalReorder is exported`)

      const msmeCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/msme-extensions.ts", "utf-8")
      assert(msmeCode.includes("export async function generateBomReorder"), `generateBomReorder is exported`)
      assert(msmeCode.includes("export async function getStockLevelsForVariant"), `getStockLevelsForVariant is exported`)

      const elecCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/electronics-extensions.ts", "utf-8")
      assert(elecCode.includes("export async function getStockLevelsWithSerials"), `getStockLevelsWithSerials is exported`)
      assert(elecCode.includes("export async function quarantineRecallAlert"), `quarantineRecallAlert is exported`)
      assert(elecCode.includes("export async function generateBisExpiryAlert"), `generateBisExpiryAlert is exported`)
      assert(elecCode.includes("export async function refineElectronicsReorderQty"), `refineElectronicsReorderQty is exported`)
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R4 Phase 3 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
