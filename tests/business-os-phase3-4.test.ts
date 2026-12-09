import { db } from "../src/lib/db"
import { isVerticalMatch, getErpTemplateForBusinessType } from "../src/lib/plans"
import { listWiredHandlerRefs } from "../src/lib/copilot/tool-handlers"
import { executeCopilotTool } from "../src/lib/copilot/tool-executor"
import { evaluateSuccessCheck } from "../src/lib/copilot/reflector"
import { getTool, invalidateCatalogueCache } from "../src/lib/copilot/tool-catalogue"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) {
    passed++
    console.log(`  ✓ ${label}`)
  } else {
    failed++
    console.error(`  ✗ ${label}`)
  }
}

async function main() {
  console.log("=== Phase 3 + 4 Business OS & Cross-Vertical Intelligence Verification ===\n")

  // 1. Vertical matcher & Master Vertical template resolution
  console.log("1. Master Vertical alias & template resolution...")
  assert(isVerticalMatch("food_beverage", "restaurant"), "food_beverage matches restaurant")
  assert(isVerticalMatch("supermarkets_kirana", "retail"), "supermarkets_kirana matches retail")
  assert(isVerticalMatch("pharmacies_wellness", "medical_store"), "pharmacies_wellness matches medical_store")
  assert(isVerticalMatch("salons_spas", "salon"), "salons_spas matches salon")
  assert(isVerticalMatch("academies_fitness", "coaching"), "academies_fitness matches coaching")
  assert(isVerticalMatch("laundry_appliances", "services"), "laundry_appliances matches services")
  assert(isVerticalMatch("d2c_brands", "msme"), "d2c_brands matches msme")
  assert(!isVerticalMatch("food_beverage", "salon"), "food_beverage does NOT match salon")
  assert(getErpTemplateForBusinessType("food_beverage").templateId === "template_2", "food_beverage maps to template_2")
  assert(getErpTemplateForBusinessType("d2c_brands").templateId === "template_4", "d2c_brands maps to template_4")

  // 2. Handler wiring & catalogue check for all 18 Phase 4 tools
  console.log("\n2. Phase 4 tool catalogue & handler verification...")
  invalidateCatalogueCache()
  const wired = new Set(listWiredHandlerRefs())
  const phase4Slugs = [
    "os.warehouse.list",
    "os.warehouse.transfer",
    "os.manufacturing.status",
    "os.crm.stale_deals",
    "os.crm.create_deal",
    "os.finance.summary",
    "os.hr.leave_status",
    "os.hr.approve_leave",
    "os.projects.status",
    "os.projects.create",
    "intelligence.sales_inventory",
    "intelligence.marketing_roi",
    "intelligence.finance_ops",
    "intelligence.hr_ops",
    "intelligence.restaurant_inventory",
    "intelligence.crm_support",
    "intelligence.manufacturing_procurement",
    "intelligence.executive_briefing",
  ]
  for (const slug of phase4Slugs) {
    const tool = await getTool(slug)
    assert(!!tool && wired.has(tool.handlerRef), `seeded & wired: ${slug}`)
  }

  // 3. All 17 Business OS models + Cross-Vertical Intelligence execution
  console.log("\n3. Creating tenant & exercising 17 Business OS models + 18 Copilot tools...")
  const tenant = await db.tenant.create({
    data: { name: "Phase34 OS Enterprises", businessType: "d2c_brands", planTier: "growth" },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `p34-${Date.now()}@test.local`,
      hashedPassword: "x:y",
      role: "owner",
    },
  })

  const execCtx = {
    tenantId: tenant.id,
    userId: user.id,
    sessionId: "p34-session",
    userRole: "owner",
  }

  try {
    // Warehouses & Stock
    const wh1 = await db.warehouse.create({
      data: { tenantId: tenant.id, name: "Mumbai Central", code: "BOM-1", city: "Mumbai", isDefault: true },
    })
    const wh2 = await db.warehouse.create({
      data: { tenantId: tenant.id, name: "Pune Hub", code: "PNQ-1", city: "Pune" },
    })
    const whStock = await db.warehouseStock.create({
      data: {
        tenantId: tenant.id,
        warehouseId: wh1.id,
        itemName: "Raw Steel Sheet",
        sku: "RAW-SS-01",
        quantity: 2,
        reorderPoint: 10,
        unitCost: 450,
      },
    })
    assert(!!whStock.id, "Warehouse + WarehouseStock created")

    // Catalog item + BOM + Work Order + Machine + Maint + QC
    const rawInvItem = await db.inventoryItem.create({
      data: {
        tenantId: tenant.id,
        skuId: "RAW-SS-01",
        name: "Raw Steel Sheet",
        unitPrice: 500,
        quantityInStock: 2,
        lowStockThreshold: 10,
      },
    })
    const fgItem = await db.inventoryItem.create({
      data: {
        tenantId: tenant.id,
        skuId: "FG-BRK-01",
        name: "Steel Bracket",
        unitPrice: 1200,
        quantityInStock: 1,
        lowStockThreshold: 5,
      },
    })
    const bom = await db.msmeBom.create({
      data: {
        tenantId: tenant.id,
        productId: fgItem.id,
        name: "Steel Bracket BOM",
        bomCode: "BOM-001",
        componentsJson: JSON.stringify([{ itemId: rawInvItem.id, qty: 3, unitCost: 450, totalCost: 1350 }]),
        standardCost: 1500,
      },
    })
    const wo = await db.msmeWorkOrder.create({
      data: {
        tenantId: tenant.id,
        bomId: bom.id,
        woNumber: "WO-0001",
        productId: fgItem.id,
        plannedQty: 5,
        status: "in_progress",
        startDate: new Date(Date.now() - 5 * 86_400_000),
        dueDate: new Date(Date.now() - 86_400_000),
      },
    })
    const machine = await db.manufacturingMachine.create({
      data: { tenantId: tenant.id, name: "CNC Press 01", status: "down", hourlyCostInr: 350 },
    })
    const maint = await db.machineMaintenanceLog.create({
      data: {
        tenantId: tenant.id,
        machineId: machine.id,
        type: "breakdown",
        status: "scheduled",
        scheduledAt: new Date(),
        costInr: 4500,
      },
    })
    const qc = await db.workOrderQualityCheck.create({
      data: {
        tenantId: tenant.id,
        workOrderId: wo.id,
        workOrderNumber: wo.woNumber,
        inspectedQty: 5,
        passedQty: 4,
        rejectedQty: 1,
        result: "conditional",
      },
    })
    assert(!!maint.id && !!qc.id, "ManufacturingMachine, MaintenanceLog & QC created")

    // CRM Deal + Quote + Matching Ticket + SLA
    const deal = await db.salesDeal.create({
      data: {
        tenantId: tenant.id,
        title: "Apex Infra Bulk Order",
        customerName: "Apex Infra",
        customerPhone: "+919820012345",
        stage: "proposal",
        valueInr: 120000,
        probability: 60,
        lastContactedAt: new Date(Date.now() - 10 * 86_400_000), // 10 days ago
      },
    })
    const quote = await db.salesQuote.create({
      data: {
        tenantId: tenant.id,
        dealId: deal.id,
        quoteNumber: "QT-2026-0001",
        customerName: "Apex Infra",
        itemsJson: JSON.stringify([{ name: "Steel Bracket", qty: 100, unitPrice: 1200, taxRate: 18 }]),
        subtotal: 120000,
        totalAmount: 141600,
      },
    })
    const ticket = await db.ticket.create({
      data: {
        tenantId: tenant.id,
        ticketNumber: "TKT-2026-0001",
        title: "Apex Infra shipment inquiry",
        status: "open",
        priority: "urgent",
        createdByName: "Owner",
        openedAt: new Date(Date.now() - 4 * 3600_000),
      },
    })
    const sla = await db.supportSlaPolicy.create({
      data: { tenantId: tenant.id, priority: "urgent", firstResponseMinutes: 15, resolutionMinutes: 120 },
    })
    assert(!!quote.id && !!sla.id && !!ticket.id, "SalesDeal, SalesQuote, Ticket & SupportSlaPolicy created")

    // HR Employee + Attendance + Leave + Appraisal
    const emp = await db.employeeRecord.create({
      data: { tenantId: tenant.id, name: "Rohan Joshi", department: "production", monthlySalary: 32000 },
    })
    const att = await db.employeeAttendance.create({
      data: { tenantId: tenant.id, employeeId: emp.id, date: new Date().toISOString().slice(0, 10), status: "present" },
    })
    const leave = await db.employeeLeaveRequest.create({
      data: { tenantId: tenant.id, employeeId: emp.id, leaveType: "casual", fromDate: "2026-12-15", toDate: "2026-12-16", days: 2 },
    })
    const appr = await db.employeeAppraisal.create({
      data: { tenantId: tenant.id, employeeId: emp.id, period: "2026-Q4", rating: 4.5 },
    })
    assert(!!att.id && !!leave.id && !!appr.id, "HR Employee, Attendance, Leave & Appraisal created")

    // Finance Budget + CostCenter + Order + Restaurant Inventory
    const cc = await db.costCenter.create({
      data: { tenantId: tenant.id, code: "CC-OPS", name: "Operations Center", budgetLimit: 50000 },
    })
    const budget = await db.financeBudget.create({
      data: { tenantId: tenant.id, department: "operations", period: "2026-12", allocatedInr: 40000, spentInr: 45000 },
    })
    const ord = await db.orderEvent.create({
      data: {
        tenantId: tenant.id,
        customerName: "Apex Infra",
        customerPhone: "+919820012345",
        items: JSON.stringify([{ name: "Steel Bracket", qty: 5, price: 1200 }]),
        totalAmount: 6000,
        channel: "widget",
        status: "completed",
      },
    })
    const restIng = await db.restInventory.create({
      data: { tenantId: tenant.id, name: "Fresh Paneer", currentStock: 2, reorderPoint: 8, reorderQty: 15, unitOfMeasure: "kg" },
    })
    assert(!!cc.id && !!budget.id && !!ord.id && !!restIng.id, "FinanceBudget, CostCenter, OrderEvent & RestInventory created")

    // Projects & Milestones
    const projRes = await executeCopilotTool(
      "os.projects.create",
      { title: "Q4 Warehouse Rollout", department: "operations", budgetInr: 75000, initialMilestone: "Commission racks" },
      execCtx
    )
    assert(projRes.success && !!projRes.data?.project?.id, "os.projects.create persists project + milestone")

    // Transfer Tool
    const trfRes = await executeCopilotTool(
      "os.warehouse.transfer",
      { fromWarehouseId: wh1.id, toWarehouseId: wh2.id, itemName: "Raw Steel Sheet", quantity: 1 },
      execCtx
    )
    assert(trfRes.success && !!trfRes.data?.transfer?.id, "os.warehouse.transfer creates StockTransfer")
    assert(
      evaluateSuccessCheck(trfRes, { path: "data.transfer.id", exists: true }).passed,
      "os.warehouse.transfer satisfies successCheck"
    )

    // Leave Approval Tool
    const leaveAprRes = await executeCopilotTool(
      "os.hr.approve_leave",
      { leaveId: leave.id, decision: "approved" },
      execCtx
    )
    assert(leaveAprRes.success && leaveAprRes.data?.leaveRequest?.status === "approved", "os.hr.approve_leave updates status")

    // Read/Status Domain Tools
    const whList = await executeCopilotTool("os.warehouse.list", { lowStockOnly: true }, execCtx)
    assert(whList.success && whList.data?.lowStockCount >= 1, "os.warehouse.list detects low warehouse stock")

    const mfgRes = await executeCopilotTool("os.manufacturing.status", {}, execCtx)
    assert(mfgRes.success && mfgRes.data?.delayedWorkOrders?.length >= 1, "os.manufacturing.status detects delayed WO")

    const staleRes = await executeCopilotTool("os.crm.stale_deals", { days: 7 }, execCtx)
    assert(staleRes.success && staleRes.data?.staleCount >= 1, "os.crm.stale_deals finds deals untouched >7 days")

    const finRes = await executeCopilotTool("os.finance.summary", {}, execCtx)
    assert(finRes.success && finRes.data?.thisMonthRevenueInr >= 6000, "os.finance.summary computes monthly revenue")

    const slaRes = await executeCopilotTool("os.projects.status", {}, execCtx)
    assert(slaRes.success && slaRes.data?.breachedTicketsCount >= 1, "os.projects.status detects SLA-breached ticket")

    // Cross-Vertical Intelligence Tools (all 8)
    const siRes = await executeCopilotTool("intelligence.sales_inventory", {}, execCtx)
    assert(siRes.success && siRes.data?.atRiskProductsCount >= 1, "intelligence.sales_inventory flags high-demand low-stock SKUs")

    const mktRes = await executeCopilotTool("intelligence.marketing_roi", {}, execCtx)
    assert(mktRes.success && mktRes.data?.orgRevenueInr >= 6000, "intelligence.marketing_roi returns attributable metrics")

    const fopsRes = await executeCopilotTool("intelligence.finance_ops", {}, execCtx)
    assert(fopsRes.success && fopsRes.data?.overBudgetDepartments?.length >= 1, "intelligence.finance_ops flags over-budget departments")

    const hopsRes = await executeCopilotTool("intelligence.hr_ops", {}, execCtx)
    assert(hopsRes.success && hopsRes.data?.activeHeadcount >= 1, "intelligence.hr_ops correlates headcount with operational load")

    const restRes = await executeCopilotTool("intelligence.restaurant_inventory", {}, execCtx)
    assert(restRes.success && restRes.data?.shortageCount >= 1, "intelligence.restaurant_inventory flags low ingredient stock")

    const crmSupRes = await executeCopilotTool("intelligence.crm_support", {}, execCtx)
    assert(
      crmSupRes.success && crmSupRes.data?.dealsWithOpenSupportComplaints?.length >= 1,
      "intelligence.crm_support links Apex Infra open ticket with open deal"
    )

    const mfgProcRes = await executeCopilotTool("intelligence.manufacturing_procurement", {}, execCtx)
    assert(
      mfgProcRes.success && mfgProcRes.data?.materialShortages?.some((s: any) => s.shortfall === 13),
      "intelligence.manufacturing_procurement computes exact 13-unit raw steel shortfall (5*3 - 2)"
    )

    const briefRes = await executeCopilotTool("intelligence.executive_briefing", {}, execCtx)
    assert(
      briefRes.success &&
        briefRes.data?.todayRevenueInr >= 6000 &&
        briefRes.data?.actionItems?.delayedProductionOrders >= 1,
      "intelligence.executive_briefing aggregates org-wide daily briefing"
    )

    // Order management + 12-Digit UTR verification tools
    const ordListRes = await executeCopilotTool("order.list", { limit: 10 }, execCtx)
    assert(ordListRes.success && ordListRes.data?.orderEvents?.length >= 1, "order.list returns recent orders")

    const ordUpdRes = await executeCopilotTool("order.update_status", { orderId: ord.id, status: "dispatched" }, execCtx)
    assert(
      ordUpdRes.success &&
        ordUpdRes.data?.order?.status === "dispatched" &&
        evaluateSuccessCheck(ordUpdRes, { path: "data.order.id", exists: true }).passed,
      "order.update_status updates order state & passes successCheck"
    )

    const utrRes = await executeCopilotTool("order.verify_utr", { orderId: ord.id, utr: "412389456712" }, execCtx)
    assert(
      utrRes.success &&
        utrRes.data?.verified === true &&
        evaluateSuccessCheck(utrRes, { path: "data.verified", equals: true }).passed,
      "order.verify_utr marks order paid with 12-digit UTR & passes successCheck"
    )
  } finally {
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }

  console.log(`\n=== Phase 3+4 Verification: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

main()
  .catch((err) => {
    console.error(err)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
