import { db } from "../src/lib/db"
import { getToolsForIndustry, getTool, invalidateCatalogueCache } from "../src/lib/copilot/tool-catalogue"
import { listWiredHandlerRefs } from "../src/lib/copilot/tool-handlers"
import { executeCopilotTool } from "../src/lib/copilot/tool-executor"
import { reflect, evaluateSuccessCheck } from "../src/lib/copilot/reflector"
import {
  buildCopilotSystemContext,
  formatContextForPlannerPrompt,
  updateTenantSkillMemory,
  listTenantMemories,
  deleteTenantMemory,
  extractDurableFacts,
} from "../src/lib/copilot/context-builder"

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
  console.log("=== Phase 1 + 2 Verification Suite ===\n")

  // 1. Coaching vertical normalization & alias resolution
  console.log("1. Coaching vertical & master vertical alias resolution...")
  invalidateCatalogueCache()
  const coachingTools = await getToolsForIndustry("coaching", undefined, { includeStubs: false })
  const academyTools = await getToolsForIndustry("academies_fitness", undefined, { includeStubs: false })
  assert(coachingTools.some((t) => t.slug === "coaching.create_exam_paper"), "coaching sees coaching.create_exam_paper")
  assert(coachingTools.some((t) => t.slug === "coaching.ai_generate_paper"), "coaching sees coaching.ai_generate_paper")
  assert(academyTools.some((t) => t.slug === "coaching.create_exam_paper"), "academies_fitness alias sees coaching.create_exam_paper")

  // 2. All R4 + coaching handlerRefs are wired
  console.log("\n2. Wired handlerRefs check...")
  const wired = new Set(listWiredHandlerRefs())
  const requiredRefs = [
    "service:salon/list_upcoming_appointments",
    "service:r4/list_low_stock",
    "service:r4/list_expiring",
    "service:r4/list_slow_moving",
    "service:r4/create_reorder_proposal",
    "service:r4/create_purchase_order",
    "service:r4/send_purchase_order",
    "service:r4/create_grn",
    "service:r4/list_suppliers",
    "service:r4/create_supplier",
    "service:r4/adjust_stock",
    "service:r4/forecast_demand",
    "service:coaching-erp/exam-service.createExam",
    "service:coaching-erp/attempt-service.autoGradeAttempt",
    "service:coaching-erp/report-card-service.generateReportCard",
    "service:coaching-erp/ai-paper-service.generateExamPaper",
    "service:coaching-erp/ai-timetable-substitution-service.approveProposal",
  ]
  for (const ref of requiredRefs) {
    assert(wired.has(ref), `handler registered: ${ref}`)
  }

  // 3. Reflector successCheck evaluation & non-stub service behavior
  console.log("\n3. Reflector successCheck & verification...")
  const checkPass = evaluateSuccessCheck({ success: true, data: { status: "sent" } }, { path: "data.status", equals: "sent" })
  const checkFail = evaluateSuccessCheck({ success: true, data: { status: "draft" } }, { path: "data.status", equals: "sent" })
  assert(checkPass.passed, "evaluateSuccessCheck passes when predicate matches")
  assert(!checkFail.passed, "evaluateSuccessCheck fails when predicate mismatches")

  const reflFail = reflect({
    toolSlug: "purchase_order.send",
    result: { success: true, data: { status: "draft" } },
    isLastStep: true,
    isStubTool: false,
    retriesLeft: 1,
    askUserCountInARow: 0,
    stepIndex: 0,
    totalSteps: 1,
    successCheck: { path: "data.status", equals: "sent" },
  })
  assert(reflFail.outcome === "replan", `failed successCheck triggers replan (got ${reflFail.outcome})`)

  const reflOk = reflect({
    toolSlug: "purchase_order.send",
    result: { success: true, data: { status: "sent" } },
    isLastStep: true,
    isStubTool: false,
    retriesLeft: 1,
    askUserCountInARow: 0,
    stepIndex: 0,
    totalSteps: 1,
    successCheck: { path: "data.status", equals: "sent" },
  })
  assert(reflOk.outcome === "finish", `passing successCheck finishes (got ${reflOk.outcome})`)

  // 4. R4 tool execution + Central Memory + workspaceContext
  console.log("\n4. R4 execution, Central Memory & workspaceContext...")
  const tenant = await db.tenant.create({
    data: { name: "Phase12 Test Store", businessType: "retail", planTier: "growth" },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `p12-${Date.now()}@test.local`,
      hashedPassword: "x:y",
      role: "owner",
    },
  })

  try {
    const lowStockTool = await getTool("inventory.list_low_stock", tenant.id)
    assert(!!lowStockTool, "inventory.list_low_stock exists in catalogue")

    const execRes = await executeCopilotTool(
      "inventory.list_low_stock",
      {},
      { tenantId: tenant.id, userId: user.id, sessionId: "test-sess", userRole: "owner" }
    )
    assert(execRes.success, "inventory.list_low_stock executes successfully")

    const extracted = extractDurableFacts("purchase_order.create", {
      success: true,
      data: { poId: "po_123", poNumber: "PO-001" },
    })
    assert(extracted?.skillSlug === "purchase_order.create", "extractDurableFacts supports purchase_order.create")
    assert(extracted?.meta?.module === "inventory", "extractDurableFacts includes module metadata")

    await updateTenantSkillMemory(tenant.id, "purchase_order.create", { lastPoNumber: "PO-001" }, { layer: "module", module: "inventory", verified: true })
    await updateTenantSkillMemory(tenant.id, "supplier.list", { expiredFlag: true }, { expiresAt: "2020-01-01T00:00:00.000Z" })

    const sysCtx = await buildCopilotSystemContext(tenant.id, "list low stock", {
      workspace: "industry_ops",
      vertical: "retail",
      module: "inventory",
    })
    assert(sysCtx.workspaceContext?.module === "inventory", "workspaceContext preserved in CopilotSystemContext")
    assert(sysCtx.tenantFacts.some((f) => f.skillSlug === "purchase_order.create"), "active memory included")
    assert(!sysCtx.tenantFacts.some((f) => f.skillSlug === "supplier.list"), "expired memory filtered out")

    const formatted = formatContextForPlannerPrompt(sysCtx)
    assert(formatted.includes("Active workspace: industry_ops / module: inventory"), "workspaceContext injected into planner prompt")

    const memList = await listTenantMemories(tenant.id)
    assert(memList.length === 2, "listTenantMemories returns all tenant memories")
    const deleted = await deleteTenantMemory(tenant.id, "supplier.list")
    assert(deleted, "deleteTenantMemory removes targeted memory")
  } finally {
    await db.copilotTenantSkillMemory.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
    await db.user.delete({ where: { id: user.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
  }

  console.log(`\n=== Phase 1+2 Verification: ${passed} passed, ${failed} failed ===`)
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
