// tests/phase1-pharmacy-erp.test.ts
//
// Phase 1 Pharmacy ERP — Compliance + Billing Core test.
// Tests via direct service calls (not HTTP) for speed + reliability.
//
// Run via: `bun tests/phase1-pharmacy-erp.test.ts`

import { db } from "../src/lib/db"
import { signToken } from "../src/lib/auth"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function run() {
  console.log("=== Phase 1: Pharmacy ERP — Compliance + Billing Core test ===\n")

  // ─── Step 0: seed test tenant ──────────────────────────────────────────
  console.log("Step 0: seed test data...")
  const tenant = await db.tenant.create({
    data: {
      name: `Pharmacy ERP Test ${Date.now()}`,
      businessType: "medical_store",
      planTier: "professional",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `pharm-${Date.now()}@test.com`,
      name: "Pharmacy Owner",
      role: "owner",
      hashedPassword: "$2a$10$dummy",
    },
  })
  console.log(`  Seeded tenant ${tenant.id}\n`)

  // ─── Step 1: Batch + FEFO ────────────────────────────────────────────────
  console.log("Step 1: Batch + FEFO picking...")
  {
    const { suggestFEFOPick, getBatchesForDrug, addBatchStock } = await import("../src/lib/pharmacy-erp/inventory-service")

    // Create a drug.
    const drug = await db.medDrug.create({
      data: {
        tenantId: tenant.id,
        name: "Crocin 500mg",
        genericName: "Paracetamol",
        category: "Pain Relief",
        form: "tablet",
        strength: "500mg",
        price: 25,
        stockQuantity: 0,
        schedule: "OTC",
        gstRate: 12,
        hsnCode: "3004",
      },
    })

    // Create 3 batches with different expiry dates.
    const now = Date.now()
    const batchA = await db.medBatch.create({
      data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "BATCH-A", expiryDate: new Date(now + 30 * 86400000), mrp: 25, ptr: 18, quantityReceived: 10, currentStock: 10, status: "active" },
    })
    const batchB = await db.medBatch.create({
      data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "BATCH-B", expiryDate: new Date(now + 60 * 86400000), mrp: 25, ptr: 18, quantityReceived: 20, currentStock: 20, status: "active" },
    })
    const batchC = await db.medBatch.create({
      data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "BATCH-C", expiryDate: new Date(now + 90 * 86400000), mrp: 25, ptr: 18, quantityReceived: 15, currentStock: 15, status: "active" },
    })

    // Test FEFO pick for 25 units: should pick 10 from A + 15 from B (earliest expiry first).
    const pick25 = await suggestFEFOPick(tenant.id, drug.id, 25)
    assertEqual(pick25.length, 2, "FEFO pick for 25 units returns 2 batches")
    assertEqual(pick25[0].batchId, batchA.id, "FEFO picks batch A first (earliest expiry)")
    assertEqual(pick25[0].pickQuantity, 10, "FEFO picks 10 from batch A")
    assertEqual(pick25[1].batchId, batchB.id, "FEFO picks batch B second")
    assertEqual(pick25[1].pickQuantity, 15, "FEFO picks 15 from batch B")

    // Test FEFO pick for 45 units (total available): should pick all 45 across 3 batches.
    const pick45 = await suggestFEFOPick(tenant.id, drug.id, 45)
    assertEqual(pick45.length, 3, "FEFO pick for 45 units returns all 3 batches")
    assertEqual(pick45.reduce((s, p) => s + p.pickQuantity, 0), 45, "Total pick = 45 (10+20+15)")

    // Test FEFO pick for more than available: should throw.
    try {
      await suggestFEFOPick(tenant.id, drug.id, 1000)
      assert(false, "FEFO should throw for insufficient stock")
    } catch (err: any) {
      assert(/insufficient/i.test(err.message), "FEFO throws 'insufficient stock' error")
    }

    // Cleanup batches for this drug.
    await db.medBatch.deleteMany({ where: { drugId: drug.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
  }
  console.log()

  // ─── Step 2: Expiry alerts ───────────────────────────────────────────────
  console.log("Step 2: Expiry alerts...")
  {
    const { getExpiryAlerts } = await import("../src/lib/pharmacy-erp/inventory-service")

    // Create a drug + batches with various expiry dates.
    const drug = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Test Drug Expiry", price: 10, stockQuantity: 0, schedule: "OTC", gstRate: 12 },
    })
    const now = Date.now()
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "EXP", expiryDate: new Date(now - 86400000), mrp: 10, ptr: 7, quantityReceived: 5, currentStock: 5, status: "expired" } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "CRIT", expiryDate: new Date(now + 15 * 86400000), mrp: 10, ptr: 7, quantityReceived: 10, currentStock: 10, status: "near_expiry" } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "WARN", expiryDate: new Date(now + 45 * 86400000), mrp: 10, ptr: 7, quantityReceived: 8, currentStock: 8, status: "near_expiry" } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "NOTI", expiryDate: new Date(now + 75 * 86400000), mrp: 10, ptr: 7, quantityReceived: 12, currentStock: 12, status: "near_expiry" } })

    const alerts = await getExpiryAlerts(tenant.id)
    assert(alerts.expired.length >= 1, `expired group has at least 1 batch (got ${alerts.expired.length})`)
    assert(alerts.critical.length >= 1, `critical group has at least 1 batch (got ${alerts.critical.length})`)
    assert(alerts.warning.length >= 1, `warning group has at least 1 batch (got ${alerts.warning.length})`)
    assert(alerts.notice.length >= 1, `notice group has at least 1 batch (got ${alerts.notice.length})`)

    // Cleanup.
    await db.medBatch.deleteMany({ where: { drugId: drug.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
  }
  console.log()

  // ─── Step 3: Schedule H validation ───────────────────────────────────────
  console.log("Step 3: Schedule H validation...")
  {
    const { validateScheduleCompliance } = await import("../src/lib/pharmacy-erp/schedule-register-service")

    // Create a Schedule H drug.
    const drug = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Azithromycin 500mg", price: 80, schedule: "H", requiresPrescription: true, gstRate: 12 },
    })

    // Try to sell without a prescription → should fail.
    const noRx = await validateScheduleCompliance(tenant.id, drug.id, undefined, "PHARM-12345")
    assertEqual(noRx.allowed, false, "Schedule H without prescription → not allowed")
    assert(/prescription required/i.test(noRx.reason), "Error mentions 'prescription required'")

    // Try without pharmacist reg number → should fail.
    const noPharmacist = await validateScheduleCompliance(tenant.id, drug.id, "fake-prescription-id", undefined)
    assertEqual(noPharmacist.allowed, false, "Schedule H without pharmacist reg → not allowed")

    // Create a valid prescription + sell with it → should pass.
    const prescription = await db.medPrescription.create({
      data: {
        tenantId: tenant.id,
        patientName: "Test Patient",
        patientPhone: "9999999999",
        medications: "[]",
        status: "verified",
        prescriptionDate: new Date(),
        validUntil: new Date(Date.now() + 30 * 86400000),
      },
    })
    const withRx = await validateScheduleCompliance(tenant.id, drug.id, prescription.id, "PHARM-12345")
    assertEqual(withRx.allowed, true, "Schedule H with valid prescription + pharmacist → allowed")

    // Try with an expired prescription → should fail.
    await db.medPrescription.update({
      where: { id: prescription.id },
      data: { validUntil: new Date(Date.now() - 86400000) },
    })
    const expiredRx = await validateScheduleCompliance(tenant.id, drug.id, prescription.id, "PHARM-12345")
    assertEqual(expiredRx.allowed, false, "Schedule H with expired prescription → not allowed")
    assert(/expired/i.test(expiredRx.reason), "Error mentions 'expired'")

    // Cleanup.
    await db.medPrescription.delete({ where: { id: prescription.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
  }
  console.log()

  // ─── Step 4: GST billing ─────────────────────────────────────────────────
  console.log("Step 4: GST billing...")
  {
    const { createPharmacySale } = await import("../src/lib/pharmacy-erp/billing-service")

    // Create drugs with different GST rates.
    const paracetamol = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Paracetamol 500mg", price: 25, schedule: "OTC", gstRate: 12, hsnCode: "3004", stockQuantity: 100 },
    })
    const insulin = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Insulin Glargine", price: 350, schedule: "H", requiresPrescription: true, gstRate: 5, hsnCode: "3004", dpcoScheduled: true, ceilingPrice: 350, stockQuantity: 50 },
    })
    const condoms = await db.medDrug.create({
      data: { tenantId: tenant.id, name: "Condoms", price: 30, schedule: "OTC", gstRate: 0, hsnCode: "3006", stockQuantity: 100 },
    })

    // Create batches for each.
    for (const d of [paracetamol, insulin, condoms]) {
      await db.medBatch.create({
        data: { tenantId: tenant.id, drugId: d.id, batchNumber: "GST-BATCH", expiryDate: new Date(Date.now() + 365 * 86400000), mrp: d.price, ptr: d.price * 0.8, quantityReceived: d.stockQuantity, currentStock: d.stockQuantity, status: "active" },
      })
    }

    // Create a valid prescription for insulin (Schedule H).
    const prescription = await db.medPrescription.create({
      data: { tenantId: tenant.id, patientName: "Test Patient", patientPhone: "9999999999", medications: "[]", status: "verified", prescriptionDate: new Date(), validUntil: new Date(Date.now() + 30 * 86400000) },
    })

    // Create a sale with all 3 drugs.
    const sale = await createPharmacySale(tenant.id, {
      items: [
        { drugId: paracetamol.id, quantity: 2, unitPrice: 25 },
        { drugId: insulin.id, quantity: 1, unitPrice: 350 },
        { drugId: condoms.id, quantity: 1, unitPrice: 30 },
      ],
      prescriptionId: prescription.id,
      pharmacistRegNumber: "PHARM-12345",
      paymentMethod: "cash",
      patientName: "Test Patient",
      prescriberName: "Dr. Test",
    })

    assert(!!sale.invoiceId, "Sale created an invoice")
    assert(sale.totalAmount > 0, `Total amount > 0 (got ₹${sale.totalAmount})`)
    assert(sale.totalGST > 0, `Total GST > 0 (got ₹${sale.totalGST})`)
    assertEqual(sale.scheduleEntries.length, 1, "1 Schedule H entry created (for insulin)")

    // Test DPCO ceiling price enforcement.
    try {
      await createPharmacySale(tenant.id, {
        items: [{ drugId: insulin.id, quantity: 1, unitPrice: 400 }], // above ceiling of 350
        prescriptionId: prescription.id,
        pharmacistRegNumber: "PHARM-12345",
        paymentMethod: "cash",
        patientName: "Test Patient",
        prescriberName: "Dr. Test",
      })
      assert(false, "DPCO ceiling price should block the sale")
    } catch (err: any) {
      assert(/ceiling/i.test(err.message), "DPCO ceiling price blocks sale with 'ceiling' in error")
    }

    // Cleanup.
    await db.medPrescription.delete({ where: { id: prescription.id } })
    for (const d of [paracetamol, insulin, condoms]) {
      await db.medBatch.deleteMany({ where: { drugId: d.id } })
      await db.medDrug.delete({ where: { id: d.id } })
    }
    await db.universalInvoice.delete({ where: { id: sale.invoiceId } }).catch(() => {})
    await db.universalInvoiceItem.deleteMany({ where: { invoiceId: sale.invoiceId } }).catch(() => {})
    await db.medScheduleRegister.deleteMany({ where: { tenantId: tenant.id } })
  }
  console.log()

  // ─── Step 5: Supplier + PO + GRN ─────────────────────────────────────────
  console.log("Step 5: Supplier + PO + GRN...")
  {
    const { createSupplier, createPurchaseOrder, receiveGoods } = await import("../src/lib/pharmacy-erp/supplier-service")

    // Create a supplier.
    const supplier = await createSupplier(tenant.id, { name: "Test Pharma Distributor", phone: "9999999999", city: "Mumbai", state: "Maharashtra" })
    assert(!!supplier.id, "Supplier created")

    // Create drugs for the PO.
    const drugA = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Drug A", price: 20, schedule: "OTC", gstRate: 12, stockQuantity: 0 } })
    const drugB = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Drug B", price: 30, schedule: "OTC", gstRate: 12, stockQuantity: 0 } })

    // Create a PO with 2 items + scheme "10+1 free" on drug A.
    const po = await createPurchaseOrder(tenant.id, {
      supplierId: supplier.id,
      items: [
        { drugId: drugA.id, drugName: "Drug A", quantity: 10, unitPrice: 15, scheme: "10+1 free" },
        { drugId: drugB.id, drugName: "Drug B", quantity: 20, unitPrice: 25 },
      ],
    })
    assert(!!po.poNumber, "PO created with a number")
    assert(po.totalAmount > 0, "PO total amount > 0")
    assert(po.schemeDiscount > 0, `PO scheme discount > 0 (₹${po.schemeDiscount}) — the 10+1 free scheme gives 1 free unit of Drug A`)
    assert(po.netAmount < po.totalAmount, `PO net amount < total amount (scheme discount applied)`)

    // Create a GRN against the PO.
    const grn = await receiveGoods(tenant.id, {
      poId: po.id,
      supplierId: supplier.id,
      items: [
        { drugId: drugA.id, drugName: "Drug A", batchNumber: "GRN-BATCH-A", expiryDate: new Date(Date.now() + 365 * 86400000).toISOString(), mrp: 20, ptr: 15, quantityReceived: 11 }, // 10 + 1 free
        { drugId: drugB.id, drugName: "Drug B", batchNumber: "GRN-BATCH-B", expiryDate: new Date(Date.now() + 365 * 86400000).toISOString(), mrp: 30, ptr: 25, quantityReceived: 20 },
      ],
    })
    assert(!!grn.grnNumber, "GRN created with a number")

    // Verify batches were created + drug stock updated.
    const batchesA = await db.medBatch.findMany({ where: { drugId: drugA.id } })
    assertEqual(batchesA.length, 1, "1 batch created for Drug A from GRN")
    const updatedDrugA = await db.medDrug.findUnique({ where: { id: drugA.id }, select: { stockQuantity: true } })
    assertEqual(updatedDrugA?.stockQuantity, 11, "Drug A stockQuantity updated to 11 (from GRN)")

    const batchesB = await db.medBatch.findMany({ where: { drugId: drugB.id } })
    assertEqual(batchesB.length, 1, "1 batch created for Drug B from GRN")
    const updatedDrugB = await db.medDrug.findUnique({ where: { id: drugB.id }, select: { stockQuantity: true } })
    assertEqual(updatedDrugB?.stockQuantity, 20, "Drug B stockQuantity updated to 20 (from GRN)")

    // Cleanup.
    await db.medBatch.deleteMany({ where: { drugId: { in: [drugA.id, drugB.id] } } })
    await db.medDrug.deleteMany({ where: { id: { in: [drugA.id, drugB.id] } } })
    await db.medPurchaseOrderItem.deleteMany({ where: { poId: po.id } })
    await db.medPurchaseOrder.delete({ where: { id: po.id } })
    await db.medGoodsReceivedNoteItem.deleteMany({ where: { grnId: grn.id } })
    await db.medGoodsReceivedNote.delete({ where: { id: grn.id } })
    await db.medSupplier.delete({ where: { id: supplier.id } })
  }
  console.log()

  // ─── Step 6: Expiry claims ───────────────────────────────────────────────
  console.log("Step 6: Expiry claims...")
  {
    const { getExpiryClaims, createExpiryClaim } = await import("../src/lib/pharmacy-erp/expiry-claims-service")

    // Create a supplier + drug + expired batch.
    const supplier = await db.medSupplier.create({ data: { tenantId: tenant.id, name: "Claim Test Supplier" } })
    const drug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Expired Drug", price: 50, schedule: "OTC", gstRate: 12, stockQuantity: 10 } })
    const batch = await db.medBatch.create({
      data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "EXPIRED-1", expiryDate: new Date(Date.now() - 86400000), mrp: 50, ptr: 35, quantityReceived: 10, currentStock: 10, status: "expired", supplierId: supplier.id },
    })

    // Create an expiry claim.
    const claim = await createExpiryClaim(tenant.id, { batchIds: [batch.id], supplierId: supplier.id })
    assert(!!claim.returnNumber, "Expiry claim created with a return number")
    assertEqual(claim.reason, "expiry", "Claim reason = 'expiry'")

    // Verify batch stock was decremented.
    const updatedBatch = await db.medBatch.findUnique({ where: { id: batch.id }, select: { currentStock: true, quantityReturned: true, status: true } })
    assertEqual(updatedBatch?.currentStock, 0, "Batch currentStock = 0 after expiry claim")
    assertEqual(updatedBatch?.quantityReturned, 10, "Batch quantityReturned = 10")
    assertEqual(updatedBatch?.status, "returned", "Batch status = 'returned'")

    // Verify supplier outstanding was credited.
    const updatedSupplier = await db.medSupplier.findUnique({ where: { id: supplier.id }, select: { outstandingBalance: true } })
    assertEqual(updatedSupplier?.outstandingBalance, -350, "Supplier outstandingBalance = -350 (credit of 10 × 35)")

    // Cleanup.
    await db.medPurchaseReturnItem.deleteMany({ where: { returnId: claim.id } })
    await db.medPurchaseReturn.delete({ where: { id: claim.id } })
    await db.medBatch.delete({ where: { id: batch.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
    await db.medSupplier.delete({ where: { id: supplier.id } })
  }
  console.log()

  // ─── Step 7: Reorder ─────────────────────────────────────────────────────
  console.log("Step 7: Reorder check + auto-PO...")
  {
    const { checkReorderLevels } = await import("../src/lib/pharmacy-erp/inventory-service")
    const { autoGeneratePO } = await import("../src/lib/pharmacy-erp/supplier-service")

    // Create a drug with reorderPoint=5, current stock=3.
    const drug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Reorder Test Drug", price: 10, schedule: "OTC", gstRate: 12, stockQuantity: 3, reorderPoint: 5, maxStockLevel: 15 } })

    const reorderList = await checkReorderLevels(tenant.id)
    const found = reorderList.find((r) => r.drugId === drug.id)
    assert(!!found, "Drug A is in the reorder list")
    assertEqual(found?.currentStock, 3, "Reorder check shows currentStock=3")
    assertEqual(found?.reorderPoint, 5, "Reorder check shows reorderPoint=5")

    // Auto-generate PO (needs a supplier — create one + a batch from that supplier).
    const supplier = await db.medSupplier.create({ data: { tenantId: tenant.id, name: "Reorder Supplier" } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "REORDER-BATCH", expiryDate: new Date(Date.now() + 365 * 86400000), mrp: 10, ptr: 7, quantityReceived: 3, currentStock: 0, quantitySold: 3, status: "active", supplierId: supplier.id } })

    const autoResult = await autoGeneratePO(tenant.id)
    assert(autoResult.generated >= 1, `Auto-PO generated at least 1 PO (got ${autoResult.generated})`)

    // Cleanup.
    await db.medBatch.deleteMany({ where: { drugId: drug.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
    if (autoResult.pos.length > 0) {
      for (const po of autoResult.pos) {
        await db.medPurchaseOrderItem.deleteMany({ where: { poId: po.id } })
        await db.medPurchaseOrder.delete({ where: { id: po.id } })
      }
    }
    await db.medSupplier.delete({ where: { id: supplier.id } })
  }
  console.log()

  // ─── Step 8: Strip-wise billing ──────────────────────────────────────────
  console.log("Step 8: Strip-wise billing...")
  {
    const { createPharmacySale } = await import("../src/lib/pharmacy-erp/billing-service")

    // Create a drug with packSize + stripsPerBox.
    const drug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Strip Test Drug", price: 5, schedule: "OTC", gstRate: 12, packSize: "10 tablets", stripsPerBox: 10, stockQuantity: 50 } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug.id, batchNumber: "STRIP-BATCH", expiryDate: new Date(Date.now() + 365 * 86400000), mrp: 5, ptr: 3.5, quantityReceived: 50, currentStock: 50, status: "active" } })

    // Create a sale for 5 strips.
    const sale = await createPharmacySale(tenant.id, {
      items: [{ drugId: drug.id, quantity: 5, unitPrice: 5 }],
      pharmacistRegNumber: "PHARM-12345",
      paymentMethod: "cash",
    })

    assert(!!sale.invoiceId, "Strip-wise sale created an invoice")

    // Verify batch stock was decremented by 5 (strips, not 50 tablets).
    const batch = await db.medBatch.findFirst({ where: { drugId: drug.id }, select: { currentStock: true, quantitySold: true } })
    assertEqual(batch?.currentStock, 45, "Batch currentStock = 45 after selling 5 strips (50 - 5)")
    assertEqual(batch?.quantitySold, 5, "Batch quantitySold = 5 (strips, not tablets)")

    // Cleanup.
    await db.medBatch.deleteMany({ where: { drugId: drug.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
    await db.universalInvoiceItem.deleteMany({ where: { invoiceId: sale.invoiceId } }).catch(() => {})
    await db.universalInvoice.delete({ where: { id: sale.invoiceId } }).catch(() => {})
  }
  console.log()

  // ─── Step 9: Pharmacist-on-duty ─────────────────────────────────────────
  console.log("Step 9: Pharmacist-on-duty tracking...")
  {
    const { validateScheduleCompliance } = await import("../src/lib/pharmacy-erp/schedule-register-service")

    // Create a Schedule H drug.
    const drug = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Pharmacist Test Drug", price: 50, schedule: "H", requiresPrescription: true, gstRate: 12 } })

    // Try to sell without pharmacistRegNumber → should fail.
    const noPharmacist = await validateScheduleCompliance(tenant.id, drug.id, undefined, undefined)
    assertEqual(noPharmacist.allowed, false, "Schedule H without pharmacist reg number → not allowed")
    assert(/pharmacist/i.test(noPharmacist.reason), "Error mentions 'pharmacist'")

    // Create a prescription.
    const prescription = await db.medPrescription.create({
      data: { tenantId: tenant.id, patientName: "Test", patientPhone: "9999999999", medications: "[]", status: "verified", prescriptionDate: new Date(), validUntil: new Date(Date.now() + 30 * 86400000) },
    })

    // Sell with pharmacistRegNumber → should pass.
    const withPharmacist = await validateScheduleCompliance(tenant.id, drug.id, prescription.id, "MH/12345/2020")
    assertEqual(withPharmacist.allowed, true, "Schedule H with pharmacist reg number → allowed")

    // Cleanup.
    await db.medPrescription.delete({ where: { id: prescription.id } })
    await db.medDrug.delete({ where: { id: drug.id } })
  }
  console.log()

  // ─── Step 10: Inventory valuation ───────────────────────────────────────
  console.log("Step 10: Inventory valuation...")
  {
    const { getInventoryValuation } = await import("../src/lib/pharmacy-erp/inventory-service")

    // Create drugs + batches with stock.
    const drug1 = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Valuation Drug 1", price: 20, schedule: "OTC", gstRate: 12, stockQuantity: 30, category: "Pain Relief" } })
    const drug2 = await db.medDrug.create({ data: { tenantId: tenant.id, name: "Valuation Drug 2", price: 50, schedule: "H", requiresPrescription: true, gstRate: 12, stockQuantity: 15, category: "Antibiotics" } })

    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug1.id, batchNumber: "VAL-1", expiryDate: new Date(Date.now() + 365 * 86400000), mrp: 20, ptr: 14, quantityReceived: 30, currentStock: 30, status: "active" } })
    await db.medBatch.create({ data: { tenantId: tenant.id, drugId: drug2.id, batchNumber: "VAL-2", expiryDate: new Date(Date.now() + 365 * 86400000), mrp: 50, ptr: 35, quantityReceived: 15, currentStock: 15, status: "active" } })

    const valuation = await getInventoryValuation(tenant.id)
    assert(valuation.totalValue > 0, `Total valuation > 0 (got ₹${valuation.totalValue})`)
    assertEqual(valuation.batchCount, 2, "Valuation includes 2 batches")
    assertEqual(valuation.drugCount, 2, "Valuation includes 2 drugs")
    assert(!!valuation.bySchedule["OTC"], "Valuation has OTC schedule group")
    assert(!!valuation.bySchedule["H"], "Valuation has H schedule group")

    // Cleanup.
    await db.medBatch.deleteMany({ where: { drugId: { in: [drug1.id, drug2.id] } } })
    await db.medDrug.deleteMany({ where: { id: { in: [drug1.id, drug2.id] } } })
  }
  console.log()

  // ─── Cleanup ────────────────────────────────────────────────────────────
  console.log("Cleanup...")
  {
    // Clean up any remaining data for this tenant.
    await db.medScheduleRegister.deleteMany({ where: { tenantId: tenant.id } })
    await db.medBatch.deleteMany({ where: { tenantId: tenant.id } })
    await db.medDrug.deleteMany({ where: { tenantId: tenant.id } })
    await db.medPrescription.deleteMany({ where: { tenantId: tenant.id } })
    await db.medRefill.deleteMany({ where: { tenantId: tenant.id } })
    await db.medPurchaseReturnItem.deleteMany({ where: { purchaseReturn: { tenantId: tenant.id } } })
    await db.medPurchaseReturn.deleteMany({ where: { tenantId: tenant.id } })
    await db.medGoodsReceivedNoteItem.deleteMany({ where: { grn: { tenantId: tenant.id } } })
    await db.medGoodsReceivedNote.deleteMany({ where: { tenantId: tenant.id } })
    await db.medPurchaseOrderItem.deleteMany({ where: { purchaseOrder: { tenantId: tenant.id } } })
    await db.medPurchaseOrder.deleteMany({ where: { tenantId: tenant.id } })
    await db.medSupplier.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log("  Cleanup complete.")
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  await db.$disconnect()
  process.exit(failed === 0 ? 0 : 1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
