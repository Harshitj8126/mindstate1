// job-work-service.ts — MSME sub-contract job work tracking.
//
// MSME ERP Phase 2.
//
// When Manoj sends out raw material to a sub-contractor for a specific operation
// (heat-treatment, plating, painting), this service tracks:
//   - Material issued (StockMovement OUT, reason="job_work_issue")
//   - 57F4 challan (required for sub-contract goods movement)
//   - Material received back (with wastage tracking)
//   - Completion (creates UniversalInvoice kind="purchase_bill" for job charges + GST)

import { db } from "../db"

export interface MaterialIssuedItem {
  itemId: string
  qty: number
  unit: string
  valuation: number
}

export interface MaterialReceivedItem {
  itemId: string
  qty: number
  condition: string
}

export interface JobWorkOrderInput {
  jobWorkerSupplierId?: string
  jobWorkerName: string
  jobWorkerUdyam?: string
  materialIssued: MaterialIssuedItem[]
  wastageAllowed?: number  // %
  jobCharges: number
  formType?: string
  challanNumber?: string
  notes?: string
}

// ─── Create Job Work Order ─────────────────────────────────────────────────────

export async function createJobWorkOrder(
  tenantId: string,
  input: JobWorkOrderInput,
) {
  const jwoCount = await db.msmeJobWorkOrder.count({ where: { tenantId } })
  const jwoNumber = `JWO-${String(jwoCount + 1).padStart(5, "0")}`

  const jwo = await db.msmeJobWorkOrder.create({
    data: {
      tenantId,
      jwoNumber,
      jobWorkerSupplierId: input.jobWorkerSupplierId || null,
      jobWorkerName: input.jobWorkerName,
      jobWorkerUdyam: input.jobWorkerUdyam || null,
      materialIssuedJson: JSON.stringify(input.materialIssued),
      materialIssuedAt: new Date(),
      wastageAllowed: input.wastageAllowed || 0,
      jobCharges: input.jobCharges,
      formType: input.formType || null,
      challanNumber: input.challanNumber || null,
      notes: input.notes || null,
      status: "material_issued",
    },
  })

  // Create StockMovement OUT for each material issued.
  for (const m of input.materialIssued) {
    const inv = await db.inventoryItem.findFirst({
      where: { id: m.itemId, tenantId },
      select: { id: true, name: true, quantityInStock: true },
    })
    if (inv) {
      await db.stockMovement.create({
        data: {
          tenantId,
          productId: m.itemId,
          productName: inv.name,
          type: "ADJUSTMENT",
          quantityChange: -m.qty,
          previousStock: inv.quantityInStock,
          newStock: inv.quantityInStock - m.qty,
          reason: "job_work_issue",
          referenceType: "MsmeJobWorkOrder",
          referenceId: jwo.id,
        },
      })
      await db.inventoryItem.update({
        where: { id: m.itemId },
        data: { quantityInStock: inv.quantityInStock - m.qty },
      })
    }
  }

  return jwo
}

// ─── 57F4 Challan ───────────────────────────────────────────────────────────────

export async function issueChallan57F4(
  tenantId: string,
  jwoId: string,
): Promise<{ pdfUrl: string; challanNumber: string }> {
  const jwo = await db.msmeJobWorkOrder.findFirst({
    where: { id: jwoId, tenantId },
    select: { id: true, jwoNumber: true },
  })
  if (!jwo) throw new Error(`Job work order ${jwoId} not found`)

  const challanNumber = `57F4-${jwo.jwoNumber}-${Date.now().toString().slice(-6)}`
  await db.msmeJobWorkOrder.update({
    where: { id: jwoId },
    data: { challanNumber },
  })

  const pdfUrl = `data:text/pdf;base64,${Buffer.from("57f4-challan-pdf").toString("base64")}`
  return { pdfUrl, challanNumber }
}

// ─── Receive Material ───────────────────────────────────────────────────────────

export async function receiveMaterial(
  tenantId: string,
  jwoId: string,
  input: {
    materialReceived: MaterialReceivedItem[]
    actualWastage?: number
  },
) {
  const jwo = await db.msmeJobWorkOrder.findFirst({
    where: { id: jwoId, tenantId },
    select: { id: true, materialIssuedJson: true, wastageAllowed: true },
  })
  if (!jwo) throw new Error(`Job work order ${jwoId} not found`)

  // Create StockMovement IN for each received material.
  for (const m of input.materialReceived) {
    const inv = await db.inventoryItem.findFirst({
      where: { id: m.itemId, tenantId },
      select: { id: true, name: true, quantityInStock: true },
    })
    if (inv) {
      await db.stockMovement.create({
        data: {
          tenantId,
          productId: m.itemId,
          productName: inv.name,
          type: "PURCHASE",
          quantityChange: m.qty,
          previousStock: inv.quantityInStock,
          newStock: inv.quantityInStock + m.qty,
          reason: "job_work_receive",
          referenceType: "MsmeJobWorkOrder",
          referenceId: jwo.id,
        },
      })
      await db.inventoryItem.update({
        where: { id: m.itemId },
        data: { quantityInStock: inv.quantityInStock + m.qty },
      })
    }
  }

  // Compute deduction if wastage exceeds allowed.
  const actualWastage = input.actualWastage || 0
  let deductionAmount = 0
  if (actualWastage > jwo.wastageAllowed) {
    const issued = JSON.parse(jwo.materialIssuedJson) as MaterialIssuedItem[]
    const totalValuation = issued.reduce((s, m) => s + m.valuation, 0)
    const excessWastagePct = actualWastage - jwo.wastageAllowed
    deductionAmount = (totalValuation * excessWastagePct) / 100
  }

  return db.msmeJobWorkOrder.update({
    where: { id: jwoId },
    data: {
      materialReceivedJson: JSON.stringify(input.materialReceived),
      materialReceivedAt: new Date(),
      actualWastage,
      status: "material_received",
    },
  })
}

// ─── Complete Job Work Order ───────────────────────────────────────────────────

export async function completeJobWorkOrder(
  tenantId: string,
  jwoId: string,
  input: { finalJobCharges: number; gstRate: number },
) {
  const jwo = await db.msmeJobWorkOrder.findFirst({
    where: { id: jwoId, tenantId },
    select: { id: true, jwoNumber: true, jobWorkerSupplierId: true, jobWorkerName: true },
  })
  if (!jwo) throw new Error(`Job work order ${jwoId} not found`)

  const gstOnJobCharges = (input.finalJobCharges * input.gstRate) / 100
  const totalPayable = input.finalJobCharges + gstOnJobCharges

  // Create UniversalInvoice (kind="purchase_bill") for the job charges.
  const invoiceCount = await db.universalInvoice.count({
    where: { tenantId, kind: "purchase_bill" },
  })
  const billNumber = `JBILL/${input.gstRate}%/${String(invoiceCount + 1).padStart(4, "0")}`

  const invoice = await db.universalInvoice.create({
    data: {
      tenantId,
      invoiceNumber: billNumber,
      kind: "purchase_bill",
      customerName: jwo.jobWorkerName,
      subtotalProducts: input.finalJobCharges,
      totalTaxable: input.finalJobCharges,
      cgstAmount: gstOnJobCharges / 2,
      sgstAmount: gstOnJobCharges / 2,
      grandTotal: totalPayable,
      paidAmount: 0,
      balanceDue: totalPayable,
      paymentStatus: "unpaid",
      status: "sent",
    },
  })

  await db.msmeJobWorkOrder.update({
    where: { id: jwoId },
    data: {
      status: "completed",
      jobCharges: input.finalJobCharges,
      gstOnJobCharges,
    },
  })

  return { invoice, gstOnJobCharges, totalPayable }
}

// ─── Get outstanding job work ───────────────────────────────────────────────────

export async function getOutstandingJobWork(tenantId: string) {
  return db.msmeJobWorkOrder.findMany({
    where: { tenantId, status: "material_issued" },
    orderBy: { materialIssuedAt: "asc" },
    select: {
      id: true, jwoNumber: true, jobWorkerName: true,
      materialIssuedAt: true, jobCharges: true,
    },
  })
}

// ─── Get job work orders ─────────────────────────────────────────────────────────

export async function getJobWorkOrders(
  tenantId: string,
  filter: { status?: string; supplierId?: string } = {},
) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.supplierId) where.jobWorkerSupplierId = filter.supplierId
  return db.msmeJobWorkOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, jwoNumber: true, jobWorkerName: true, jobWorkerUdyam: true,
      materialIssuedAt: true, materialReceivedAt: true, wastageAllowed: true,
      actualWastage: true, jobCharges: true, gstOnJobCharges: true,
      formType: true, challanNumber: true, status: true,
    },
  })
}

// ─── Job Work Return ───────────────────────────────────────────────────────────

export async function createJobWorkReturn(
  tenantId: string,
  input: {
    jobWorkOrderId: string
    materialReturned: MaterialReceivedItem[]
    deductionAmount?: number
    notes?: string
  },
) {
  return db.msmeJobWorkReturn.create({
    data: {
      tenantId,
      jobWorkOrderId: input.jobWorkOrderId,
      materialReturnedJson: JSON.stringify(input.materialReturned),
      deductionAmount: input.deductionAmount || 0,
      status: "received",
      notes: input.notes || null,
    },
  })
}
