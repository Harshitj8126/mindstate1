// bom-service.ts — MSME Bill of Material + work orders + shop floor + cost variance.
//
// MSME ERP Phase 2.

import { db } from "../db"

export interface BomComponentInput {
  itemId: string  // FK to InventoryItem
  qty: number
  unitCost: number
}

export interface BomInput {
  productId: string  // FK to InventoryItem (finished good)
  name: string
  components: BomComponentInput[]
  labourCost?: number
  overheadCost?: number
}

// ─── BOM CRUD ───────────────────────────────────────────────────────────────────

export async function createBom(tenantId: string, input: BomInput) {
  const components = input.components.map(c => ({
    ...c,
    totalCost: c.qty * c.unitCost,
  }))
  const componentsTotal = components.reduce((s, c) => s + c.totalCost, 0)
  const standardCost = componentsTotal + (input.labourCost || 0) + (input.overheadCost || 0)

  // Generate sequential BOM code.
  const bomCount = await db.msmeBom.count({ where: { tenantId } })
  const bomCode = `BOM-${String(bomCount + 1).padStart(3, "0")}`

  return db.msmeBom.create({
    data: {
      tenantId,
      productId: input.productId,
      name: input.name,
      bomCode,
      componentsJson: JSON.stringify(components),
      labourCost: input.labourCost || 0,
      overheadCost: input.overheadCost || 0,
      standardCost,
      revision: 1,
      isActive: true,
    },
  })
}

export async function getBoms(tenantId: string, productId?: string) {
  const where: any = { tenantId, isActive: true }
  if (productId) where.productId = productId
  return db.msmeBom.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, name: true, bomCode: true, standardCost: true,
      revision: true, productId: true,
      _count: { select: { workOrders: true } },
    },
  })
}

export async function getBomDetail(tenantId: string, bomId: string) {
  return db.msmeBom.findFirst({
    where: { id: bomId, tenantId },
    include: { workOrders: { orderBy: { createdAt: "desc" }, take: 10 } },
  })
}

export async function updateBom(
  tenantId: string,
  bomId: string,
  patch: Partial<BomInput>,
) {
  const existing = await db.msmeBom.findFirst({
    where: { id: bomId, tenantId },
    select: { id: true, revision: true, componentsJson: true, labourCost: true, overheadCost: true },
  })
  if (!existing) throw new Error(`BOM ${bomId} not found`)

  const components = patch.components
    ? patch.components.map((c: any) => ({ ...c, totalCost: c.qty * c.unitCost }))
    : JSON.parse(existing.componentsJson)
  const labourCost = patch.labourCost ?? existing.labourCost
  const overheadCost = patch.overheadCost ?? existing.overheadCost

  const componentsTotal = components.reduce((s: number, c: any) => s + c.totalCost, 0)
  const standardCost = componentsTotal + labourCost + overheadCost

  // Auto-increment revision if components or costs changed.
  const revision = (patch.components || patch.labourCost !== undefined || patch.overheadCost !== undefined)
    ? existing.revision + 1
    : existing.revision

  return db.msmeBom.update({
    where: { id: bomId },
    data: {
      ...(patch.name ? { name: patch.name } : {}),
      ...(patch.components ? { componentsJson: JSON.stringify(components) } : {}),
      ...(patch.labourCost !== undefined ? { labourCost } : {}),
      ...(patch.overheadCost !== undefined ? { overheadCost } : {}),
      standardCost,
      revision,
      ...(patch.productId ? { productId: patch.productId } : {}),
    },
  })
}

// ─── Work Order ─────────────────────────────────────────────────────────────────

export async function createWorkOrder(
  tenantId: string,
  input: {
    bomId: string
    plannedQty: number
    branchId?: string
    startDate: Date
    dueDate?: Date
    notes?: string
  },
) {
  // Get the BOM to fetch the productId (finished good).
  const bom = await db.msmeBom.findFirst({
    where: { id: input.bomId, tenantId },
    select: { id: true, productId: true },
  })
  if (!bom) throw new Error(`BOM ${input.bomId} not found`)

  const woCount = await db.msmeWorkOrder.count({ where: { tenantId } })
  const woNumber = `WO-${String(woCount + 1).padStart(5, "0")}`

  return db.msmeWorkOrder.create({
    data: {
      tenantId,
      bomId: input.bomId,
      woNumber,
      branchId: input.branchId || null,
      productId: bom.productId,
      plannedQty: input.plannedQty,
      status: "open",
      startDate: input.startDate,
      dueDate: input.dueDate || null,
      notes: input.notes || null,
    },
  })
}

export async function getWorkOrders(
  tenantId: string,
  filter: { status?: string; bomId?: string; branchId?: string } = {},
) {
  const where: any = { tenantId }
  if (filter.status) where.status = filter.status
  if (filter.bomId) where.bomId = filter.bomId
  if (filter.branchId) where.branchId = filter.branchId
  return db.msmeWorkOrder.findMany({
    where,
    orderBy: { createdAt: "desc" },
    select: {
      id: true, woNumber: true, plannedQty: true, completedQty: true,
      rejectedQty: true, status: true, startDate: true, dueDate: true,
      bom: { select: { name: true, bomCode: true, standardCost: true } },
      _count: { select: { shopFloorEntries: true } },
    },
  })
}

export async function getWorkOrderDetail(tenantId: string, workOrderId: string) {
  return db.msmeWorkOrder.findFirst({
    where: { id: workOrderId, tenantId },
    include: {
      bom: true,
      shopFloorEntries: { orderBy: { createdAt: "desc" } },
    },
  })
}

// ─── Shop Floor Entry ───────────────────────────────────────────────────────────

export async function logShopFloorEntry(
  tenantId: string,
  input: {
    workOrderId: string
    operationName: string
    qtyIn: number
    qtyOut: number
    qtyWastage?: number
    operatorContactId?: string
    shiftStartTime: Date
    shiftEndTime?: Date
    durationMinutes?: number
    notes?: string
  },
) {
  const wo = await db.msmeWorkOrder.findFirst({
    where: { id: input.workOrderId, tenantId },
    select: { id: true, completedQty: true, rejectedQty: true, plannedQty: true, status: true },
  })
  if (!wo) throw new Error(`Work order ${input.workOrderId} not found`)
  if (wo.status === "completed") throw new Error("Work order is already completed")

  const entry = await db.msmeShopFloorEntry.create({
    data: {
      tenantId,
      workOrderId: input.workOrderId,
      operationName: input.operationName,
      qtyIn: input.qtyIn,
      qtyOut: input.qtyOut,
      qtyWastage: input.qtyWastage || 0,
      operatorContactId: input.operatorContactId || null,
      shiftStartTime: input.shiftStartTime,
      shiftEndTime: input.shiftEndTime || null,
      durationMinutes: input.durationMinutes || null,
      notes: input.notes || null,
    },
  })

  // Update the work order's completed + rejected qty.
  // In a sequential manufacturing process (cut → assemble → paint), the output
  // of operation N is the input to operation N+1. So completedQty should be
  // the LATEST operation's qtyOut (the actual finished goods produced), not
  // the sum of all operations' outputs. RejectedQty is cumulative (total wastage
  // across all operations).
  const newCompletedQty = input.qtyOut  // SET (not add) — latest operation's output
  const newRejectedQty = wo.rejectedQty + (input.qtyWastage || 0)  // cumulative wastage
  const newStatus = newCompletedQty >= wo.plannedQty ? "completed" : "in_progress"

  await db.msmeWorkOrder.update({
    where: { id: input.workOrderId },
    data: {
      completedQty: newCompletedQty,
      rejectedQty: newRejectedQty,
      status: newStatus,
      ...(newStatus === "completed" ? { closedAt: new Date() } : {}),
    },
  })

  return entry
}

// ─── Close Work Order ───────────────────────────────────────────────────────────

export async function closeWorkOrder(tenantId: string, workOrderId: string) {
  const wo = await db.msmeWorkOrder.findFirst({
    where: { id: workOrderId, tenantId },
    include: { bom: true },
  })
  if (!wo) throw new Error(`Work order ${workOrderId} not found`)
  if (wo.status === "completed") throw new Error("Already completed")

  // Create StockMovement IN for the finished good.
  await db.stockMovement.create({
    data: {
      tenantId,
      productId: wo.productId,
      productName: wo.bom.name,
      type: "PURCHASE",
      quantityChange: wo.completedQty,
      previousStock: 0,
      newStock: wo.completedQty,
      reason: "work_order_completion",
      referenceType: "MsmeWorkOrder",
      referenceId: wo.id,
    },
  })

  // Create StockMovement OUT for each component consumed.
  const components = JSON.parse(wo.bom.componentsJson) as BomComponentInput[]
  for (const c of components) {
    const componentInv = await db.inventoryItem.findFirst({
      where: { id: c.itemId, tenantId },
      select: { id: true, name: true, quantityInStock: true },
    })
    if (componentInv) {
      const consumeQty = c.qty * wo.plannedQty  // per-unit qty × planned qty
      await db.stockMovement.create({
        data: {
          tenantId,
          productId: c.itemId,
          productName: componentInv.name,
          type: "ADJUSTMENT",
          quantityChange: -consumeQty,
          previousStock: componentInv.quantityInStock,
          newStock: componentInv.quantityInStock - consumeQty,
          reason: "work_order_consumption",
          referenceType: "MsmeWorkOrder",
          referenceId: wo.id,
        },
      })
      // Update the InventoryItem stock.
      await db.inventoryItem.update({
        where: { id: c.itemId },
        data: { quantityInStock: componentInv.quantityInStock - consumeQty },
      })
    }
  }

  return db.msmeWorkOrder.update({
    where: { id: workOrderId },
    data: { status: "completed", closedAt: new Date() },
  })
}

// ─── Cost Variance ───────────────────────────────────────────────────────────────

export async function getWorkOrderCostVariance(tenantId: string, workOrderId: string) {
  const wo = await db.msmeWorkOrder.findFirst({
    where: { id: workOrderId, tenantId },
    include: { bom: true, shopFloorEntries: true },
  })
  if (!wo) throw new Error(`Work order ${workOrderId} not found`)

  const standardCost = wo.bom.standardCost * wo.plannedQty

  // Actual cost = material consumed × actual unitCost + labour hours × rate.
  // For dev: approximate with planned qty × BOM component costs + total wastage × avg component cost.
  const components = JSON.parse(wo.bom.componentsJson) as BomComponentInput[]
  const componentsTotal = components.reduce((s, c) => s + c.qty * c.unitCost * wo.plannedQty, 0)
  const totalWastage = wo.shopFloorEntries.reduce((s, e) => s + e.qtyWastage, 0)
  const avgComponentCost = components.length > 0
    ? components.reduce((s, c) => s + c.unitCost, 0) / components.length
    : 0
  const wastageCost = totalWastage * avgComponentCost
  const actualCost = componentsTotal + wo.bom.labourCost * wo.plannedQty + wo.bom.overheadCost * wo.plannedQty + wastageCost

  return {
    standardCost,
    actualCost,
    variance: standardCost - actualCost,
    variancePct: standardCost > 0 ? Math.round(((standardCost - actualCost) / standardCost) * 100) : 0,
  }
}
