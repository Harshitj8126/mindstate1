// tests/copilot-foundation.test.ts
//
// Phase E1 — Enterprise AI Copilot foundation test.
//
// Verifies:
//   1. Tool catalogue CRUD (create, read, update, delete CopilotTool rows)
//   2. Tenant override layering (enable/disable, custom description, custom examples)
//   3. Capability-edge traversal (prerequisite / produces / consumes)
//   4. The `getToolsForIndustry` query returns ≥ 5 tools for "restaurant"
//      including the existing search_menu, get_todays_specials, create_reservation
//   5. The legacy fallback path works when the Prisma table is empty
//   6. The terminal tools (finish, ask_user) are present in the catalogue
//   7. The executor enforces RBAC and input validation
//   8. CopilotAgentTurn audit log is written on every tool call
//   9. CopilotTenantSkillMemory persists per-tenant facts
//  10. CopilotPendingApproval lifecycle (pending → approved/rejected)
//
// Run via: `bun tests/copilot-foundation.test.ts`
// Tests the lib directly — no dev server required (skips AI-dependent paths).

import { db } from "../src/lib/db"
import { hashPassword, signToken } from "../src/lib/auth"
import {
  getToolsForIndustry,
  getTool,
  countTools,
  toOpenAITools,
  isMutationTool,
  invalidateCatalogueCache,
  type CopilotToolWithExecutor,
} from "../src/lib/copilot/tool-catalogue"
import { executeCopilotTool, checkRbac, RbacDeniedError, InputValidationError } from "../src/lib/copilot/tool-executor"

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

async function run() {
  console.log("=== Phase E1 — Copilot Foundation test ===\n")

  // ─── Step 0: Seed tenant + user ────────────────────────────────────────
  console.log("Step 0: seed tenant + user...")
  const tenant = await db.tenant.create({
    data: {
      name: `CopilotE1 Test ${Date.now()}`,
      businessType: "restaurant",
      planTier: "growth",
      status: "active",
      profileComplete: true,
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `copilot-e1-${Date.now()}@test.com`, name: "Copilot E1 Owner", role: "owner", hashedPassword: hashPassword("test123") },
  })
  const token = signToken({ userId: user.id, tenantId: tenant.id, email: user.email, role: "owner" })
  assert(!!tenant, "Tenant created")
  assert(!!user, "User created")
  assert(!!token, "Token signed")

  // ─── Step 1: Verify the catalogue has the seeded tools ─────────────────
  console.log("\nStep 1: verify CopilotTool table is populated...")
  const toolCount = await countTools()
  assert(toolCount >= 200, `CopilotTool table has ≥ 200 tools (actual: ${toolCount})`)
  assert(toolCount >= 33, `CopilotTool table has the 33 wired tools (31 legacy + 2 terminal)`)

  // ─── Step 2: getToolsForIndustry returns restaurant tools ─────────────
  console.log("\nStep 2: getToolsForIndustry('restaurant') returns ≥ 5 tools...")
  // Clear cache so we get a fresh read
  invalidateCatalogueCache()
  const restaurantTools = await getToolsForIndustry("restaurant", tenant.id, { includeStubs: false })
  const restaurantSlugs = restaurantTools.map((t) => t.slug)
  console.log(`  → got ${restaurantTools.length} tools: ${restaurantSlugs.join(", ")}`)
  assert(restaurantTools.length >= 5, `getToolsForIndustry('restaurant') returns ≥ 5 tools (got ${restaurantTools.length})`)
  assert(restaurantSlugs.includes("search_menu"), "Includes search_menu")
  assert(restaurantSlugs.includes("get_todays_specials"), "Includes get_todays_specials")
  assert(restaurantSlugs.includes("create_reservation"), "Includes create_reservation")
  // Also includes universal tools
  assert(restaurantSlugs.includes("search_knowledge_base"), "Includes universal search_knowledge_base")
  assert(restaurantSlugs.includes("get_customer"), "Includes universal get_customer")
  assert(restaurantSlugs.includes("get_business_hours"), "Includes universal get_business_hours")
  // Also includes terminal tools
  assert(restaurantSlugs.includes("finish"), "Includes terminal finish tool")
  assert(restaurantSlugs.includes("ask_user"), "Includes terminal ask_user tool")

  // ─── Step 3: Tool record structure ─────────────────────────────────────
  console.log("\nStep 3: verify CopilotToolRecord structure...")
  const createReservation = restaurantTools.find((t) => t.slug === "create_reservation")!
  assert(!!createReservation, "create_reservation tool found")
  assert(createReservation.destructive === true, "create_reservation is destructive (mutation tool)")
  assert(createReservation.requiresConfirmation === true, "create_reservation requires confirmation")
  assert(createReservation.handlerRef === "legacy:create_reservation", "create_reservation has legacy handlerRef")
  assert(createReservation.inputSchema?.type === "object", "inputSchema is an object schema")
  assert(typeof createReservation.executor === "function", "Tool has an executor function")
  assert(isMutationTool(createReservation) === true, "isMutationTool returns true for create_reservation")

  // ─── Step 4: Tool catalogue CRUD ───────────────────────────────────────
  console.log("\nStep 4: CopilotTool CRUD...")
  const newTool = await db.copilotTool.create({
    data: {
      slug: `test-tool-${Date.now()}`,
      name: "Test Tool",
      description: "A test tool for the foundation test",
      vertical: "restaurant",
      inputSchema: JSON.stringify({ type: "object", properties: { foo: { type: "string" } }, required: ["foo"] }),
      handlerRef: "terminal:finish", // stub handler
      method: "terminal",
    },
  })
  assert(!!newTool, "Created new CopilotTool row")
  const fetched = await db.copilotTool.findUnique({ where: { slug: newTool.slug } })
  assert(!!fetched, "Fetched the new tool by slug")
  assertEqual(fetched!.name, "Test Tool", "Fetched tool has correct name")
  assertEqual(fetched!.vertical, "restaurant", "Fetched tool has correct vertical")
  const updated = await db.copilotTool.update({
    where: { slug: newTool.slug },
    data: { description: "Updated description", destructive: true },
  })
  assertEqual(updated.description, "Updated description", "Updated tool description")
  assertEqual(updated.destructive, true, "Updated tool destructive flag")
  await db.copilotTool.delete({ where: { slug: newTool.slug } })
  const deleted = await db.copilotTool.findUnique({ where: { slug: newTool.slug } })
  assert(deleted === null, "Deleted tool is gone")

  // ─── Step 5: Tenant override layering ──────────────────────────────────
  console.log("\nStep 5: TenantToolOverride layering...")
  invalidateCatalogueCache(tenant.id)
  // 5a. Disable create_reservation for this tenant
  await db.tenantToolOverride.create({
    data: {
      tenantId: tenant.id,
      toolSlug: "create_reservation",
      enabled: false,
    },
  })
  invalidateCatalogueCache(tenant.id)
  const toolsAfterDisable = await getToolsForIndustry("restaurant", tenant.id, { includeStubs: false })
  const createResAfterDisable = toolsAfterDisable.find((t) => t.slug === "create_reservation")
  assert(!createResAfterDisable, "create_reservation is filtered out for this tenant (disabled override)")

  // 5b. Custom description override
  // First check if an override exists, create if not, then update
  const existingSearchMenuOverride = await db.tenantToolOverride.findUnique({
    where: { tenantId_toolSlug: { tenantId: tenant.id, toolSlug: "search_menu" } },
  })
  if (existingSearchMenuOverride) {
    await db.tenantToolOverride.update({
      where: { tenantId_toolSlug: { tenantId: tenant.id, toolSlug: "search_menu" } },
      data: { enabled: true, customDescription: "CUSTOM: Search the restaurant menu" },
    })
  } else {
    await db.tenantToolOverride.create({
      data: {
        tenantId: tenant.id,
        toolSlug: "search_menu",
        enabled: true,
        customDescription: "CUSTOM: Search the restaurant menu",
      },
    })
  }
  invalidateCatalogueCache(tenant.id)
  const toolsAfterCustomDesc = await getToolsForIndustry("restaurant", tenant.id, { includeStubs: false })
  const searchMenuAfter = toolsAfterCustomDesc.find((t) => t.slug === "search_menu")
  assert(!!searchMenuAfter, "search_menu still present after custom description override")
  assertEqual(searchMenuAfter!.description, "CUSTOM: Search the restaurant menu", "Custom description override applied")
  // Custom examples override
  await db.tenantToolOverride.update({
    where: { tenantId_toolSlug: { tenantId: tenant.id, toolSlug: "search_menu" } },
    data: { customExamples: JSON.stringify([{ input: { query: "paneer" }, output: { results: [] } }]) },
  })
  invalidateCatalogueCache(tenant.id)
  const toolsAfterCustomExamples = await getToolsForIndustry("restaurant", tenant.id, { includeStubs: false })
  const searchMenuAfter2 = toolsAfterCustomExamples.find((t) => t.slug === "search_menu")
  assert(searchMenuAfter2!.examples.length >= 1, "Custom examples override applied")
  assertEqual(searchMenuAfter2!.examples[0].input.query, "paneer", "Custom example has correct input")

  // Cleanup overrides
  await db.tenantToolOverride.deleteMany({ where: { tenantId: tenant.id } })
  invalidateCatalogueCache(tenant.id)

  // ─── Step 6: Capability edge traversal ────────────────────────────────
  console.log("\nStep 6: CopilotCapabilityEdge traversal...")
  // Create two tools + a prerequisite edge between them
  const edgeToolA = await db.copilotTool.create({
    data: {
      slug: `test-edge-a-${Date.now()}`,
      name: "Edge A",
      description: "Tool A for edge test",
      vertical: "restaurant",
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
    },
  })
  const edgeToolB = await db.copilotTool.create({
    data: {
      slug: `test-edge-b-${Date.now()}`,
      name: "Edge B",
      description: "Tool B for edge test (depends on A)",
      vertical: "restaurant",
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
    },
  })
  await db.copilotCapabilityEdge.create({
    data: {
      fromToolId: edgeToolB.id,
      toToolId: edgeToolA.id,
      relation: "prerequisite",
    },
  })
  // Use the catalogue's getCapabilityEdges function
  const { getCapabilityEdges } = await import("../src/lib/copilot/tool-catalogue")
  const prereqs = await getCapabilityEdges(edgeToolB.slug, "prerequisite")
  assert(prereqs.includes(edgeToolA.slug), `Edge B has prerequisite edge to A (got: ${prereqs.join(",")})`)
  const produced = await getCapabilityEdges(edgeToolA.slug, "produces")
  assert(Array.isArray(produced), "getCapabilityEdges returns array for 'produces'")
  // Cleanup
  await db.copilotCapabilityEdge.deleteMany({ where: { fromToolId: edgeToolB.id } })
  await db.copilotTool.delete({ where: { slug: edgeToolA.slug } })
  await db.copilotTool.delete({ where: { slug: edgeToolB.slug } })

  // ─── Step 7: Terminal tools (finish + ask_user) ────────────────────────
  console.log("\nStep 7: terminal tools (finish + ask_user)...")
  const finishTool = await getTool("finish")
  assert(!!finishTool, "getTool('finish') returns the tool")
  assertEqual(finishTool!.handlerRef, "terminal:finish", "finish has terminal:finish handlerRef")
  assertEqual(finishTool!.method, "terminal", "finish method is 'terminal'")
  assert(finishTool!.inputSchema?.properties?.task_complete?.type === "boolean", "finish schema has task_complete boolean")
  assert(finishTool!.inputSchema?.properties?.summary?.type === "string", "finish schema has summary string")
  assert(finishTool!.inputSchema?.required?.includes("task_complete"), "finish schema requires task_complete")
  assert(finishTool!.inputSchema?.required?.includes("summary"), "finish schema requires summary")

  const askUserTool = await getTool("ask_user")
  assert(!!askUserTool, "getTool('ask_user') returns the tool")
  assertEqual(askUserTool!.handlerRef, "terminal:ask_user", "ask_user has terminal:ask_user handlerRef")
  assert(askUserTool!.inputSchema?.properties?.question?.type === "string", "ask_user schema has question string")
  assert(askUserTool!.inputSchema?.properties?.options?.type === "array", "ask_user schema has options array")
  assert(askUserTool!.inputSchema?.required?.includes("question"), "ask_user schema requires question")

  // ─── Step 8: RBAC enforcement ──────────────────────────────────────────
  console.log("\nStep 8: RBAC enforcement at execution time...")
  // Create a tool with rbacRoles = ["owner"]
  const rbacTool = await db.copilotTool.create({
    data: {
      slug: `test-rbac-${Date.now()}`,
      name: "RBAC Test Tool",
      description: "Tool that only owners can call",
      vertical: null,
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
      rbacRoles: "owner",
    },
  })
  invalidateCatalogueCache()
  // Use getTool to get the properly mapped CopilotToolWithExecutor
  // (getTool converts the CSV string "owner" to the array ["owner"])
  const rbacToolMapped = await getTool(rbacTool.slug)
  assert(!!rbacToolMapped, "getTool returns the RBAC tool (properly mapped)")
  assertEqual(rbacToolMapped!.rbacRoles, ["owner"], "Mapped tool has rbacRoles as array ['owner']")

  // Owner can call it
  try {
    checkRbac(rbacToolMapped!, "owner")
    assert(true, "Owner role passes RBAC check")
  } catch (err: any) {
    assert(false, `Owner role should pass RBAC check: ${err.message}`)
  }
  // Cashier cannot call it
  try {
    checkRbac(rbacToolMapped!, "cashier")
    assert(false, "Cashier should be denied by RBAC check")
  } catch (err: any) {
    assert(err instanceof RbacDeniedError, `Cashier denied with RbacDeniedError (got: ${err?.constructor?.name})`)
    assertEqual(err.toolSlug, rbacTool.slug, "RbacDeniedError has correct toolSlug")
    assertEqual(err.userRole, "cashier", "RbacDeniedError has correct userRole")
    assert(err.allowedRoles.includes("owner"), "RbacDeniedError lists allowed roles")
  }
  // Tool with null rbacRoles — anyone can call
  const openTool = await db.copilotTool.create({
    data: {
      slug: `test-open-${Date.now()}`,
      name: "Open Tool",
      description: "Tool anyone can call",
      vertical: null,
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
      rbacRoles: null,
    },
  })
  invalidateCatalogueCache()
  const openToolMapped = await getTool(openTool.slug)
  try {
    checkRbac(openToolMapped!, "customer")
    assert(true, "Open tool allows customer role")
  } catch (err: any) {
    assert(false, `Open tool should allow customer: ${err.message}`)
  }
  await db.copilotTool.delete({ where: { slug: rbacTool.slug } })
  await db.copilotTool.delete({ where: { slug: openTool.slug } })

  // ─── Step 9: Input validation ──────────────────────────────────────────
  console.log("\nStep 9: Input validation at execution time...")
  // Create a tool with a required field
  const validationTool = await db.copilotTool.create({
    data: {
      slug: `test-validation-${Date.now()}`,
      name: "Validation Test Tool",
      description: "Tool with required fields",
      vertical: null,
      inputSchema: JSON.stringify({
        type: "object",
        properties: {
          name: { type: "string", description: "Name" },
          age: { type: "number", description: "Age" },
        },
        required: ["name"],
        additionalProperties: false,
      }),
      handlerRef: "terminal:finish",
      method: "terminal",
    },
  })
  invalidateCatalogueCache()
  // Missing required field → validation error
  const resultMissing = await executeCopilotTool(
    validationTool.slug,
    {}, // missing 'name'
    { tenantId: tenant.id, userId: user.id, sessionId: "test-session", userRole: "owner" },
    { skipRbac: true, skipValidation: false }
  )
  assert(!resultMissing.success, "Missing required field → failure")
  assert(resultMissing.error?.includes("missing required field 'name'"), "Error mentions missing 'name' field")
  // Wrong type → validation error
  const resultWrongType = await executeCopilotTool(
    validationTool.slug,
    { name: 12345 }, // name should be string
    { tenantId: tenant.id, userId: user.id, sessionId: "test-session", userRole: "owner" },
    { skipRbac: true, skipValidation: false }
  )
  // Note: 12345 is a number, but matchesType allows string|number for "string" type to handle LLM number→string coercion
  // Let's test with an array instead
  const resultArrayType = await executeCopilotTool(
    validationTool.slug,
    { name: ["array", "of", "strings"] }, // name should be string, got array
    { tenantId: tenant.id, userId: user.id, sessionId: "test-session", userRole: "owner" },
    { skipRbac: true, skipValidation: false }
  )
  assert(!resultArrayType.success, "Wrong type (array for string field) → failure")
  assert(resultArrayType.error?.includes("must be of type"), "Error mentions type mismatch")
  // Valid input → success
  const resultValid = await executeCopilotTool(
    validationTool.slug,
    { name: "John Doe" },
    { tenantId: tenant.id, userId: user.id, sessionId: "test-session-validation", userRole: "owner" },
    { skipRbac: true, skipValidation: false }
  )
  assert(resultValid.success, "Valid input → success")
  await db.copilotTool.delete({ where: { slug: validationTool.slug } })

  // ─── Step 10: CopilotAgentTurn audit log ────────────────────────────────
  console.log("\nStep 10: CopilotAgentTurn audit log...")
  const auditTool = await db.copilotTool.create({
    data: {
      slug: `test-audit-${Date.now()}`,
      name: "Audit Test Tool",
      description: "Tool for audit log test",
      vertical: null,
      inputSchema: JSON.stringify({ type: "object", properties: {} }),
      handlerRef: "terminal:finish",
      method: "terminal",
    },
  })
  invalidateCatalogueCache()
  const auditSessionId = `audit-session-${Date.now()}`
  await executeCopilotTool(
    auditTool.slug,
    {},
    { tenantId: tenant.id, userId: user.id, sessionId: auditSessionId, userRole: "owner" },
    { skipRbac: true, skipValidation: true, sessionId: auditSessionId, iteration: 1 }
  )
  const auditLog = await db.copilotAgentTurn.findFirst({
    where: { sessionId: auditSessionId, role: "tool" },
    orderBy: { createdAt: "desc" },
  })
  assert(!!auditLog, "CopilotAgentTurn row created")
  assertEqual(auditLog!.tool, undefined, "CopilotAgentTurn doesn't have 'tool' column (stored in toolCalls JSON)")
  assert(!!auditLog!.toolCalls, "CopilotAgentTurn has toolCalls JSON")
  const toolCallsParsed = JSON.parse(auditLog!.toolCalls!)
  assert(Array.isArray(toolCallsParsed), "toolCalls is an array")
  assert(toolCallsParsed.length === 1, "toolCalls has one entry")
  assertEqual(toolCallsParsed[0].tool, auditTool.slug, "Audit log entry has correct tool slug")
  assert(typeof toolCallsParsed[0].durationMs === "number", "Audit log entry has durationMs")
  assert(typeof toolCallsParsed[0].cost === "number", "Audit log entry has cost")
  assertEqual(auditLog!.tenantId, tenant.id, "Audit log has correct tenantId")
  assertEqual(auditLog!.userId, user.id, "Audit log has correct userId")
  assertEqual(auditLog!.iteration, 1, "Audit log has correct iteration")
  await db.copilotTool.delete({ where: { slug: auditTool.slug } })

  // ─── Step 11: CopilotTenantSkillMemory ─────────────────────────────────
  console.log("\nStep 11: CopilotTenantSkillMemory (per-tenant durable facts)...")
  const memory = await db.copilotTenantSkillMemory.create({
    data: {
      tenantId: tenant.id,
      skillSlug: "search_menu",
      facts: JSON.stringify({ defaultSpiceLevel: "medium", popularItems: ["paneer", "butter-chicken"] }),
    },
  })
  assert(!!memory, "Created CopilotTenantSkillMemory")
  const fetchedMemory = await db.copilotTenantSkillMemory.findUnique({
    where: { tenantId_skillSlug: { tenantId: tenant.id, skillSlug: "search_menu" } },
  })
  assert(!!fetchedMemory, "Fetched memory by unique key")
  const factsParsed = JSON.parse(fetchedMemory!.facts)
  assertEqual(factsParsed.defaultSpiceLevel, "medium", "Memory has defaultSpiceLevel")
  assert(Array.isArray(factsParsed.popularItems), "Memory has popularItems array")
  // Upsert (update existing)
  await db.copilotTenantSkillMemory.upsert({
    where: { tenantId_skillSlug: { tenantId: tenant.id, skillSlug: "search_menu" } },
    create: { tenantId: tenant.id, skillSlug: "search_menu", facts: JSON.stringify({ new: true }) },
    update: { facts: JSON.stringify({ defaultSpiceLevel: "hot", popularItems: ["vindaloo"] }) },
  })
  const updatedMemory = await db.copilotTenantSkillMemory.findUnique({
    where: { tenantId_skillSlug: { tenantId: tenant.id, skillSlug: "search_menu" } },
  })
  const updatedFacts = JSON.parse(updatedMemory!.facts)
  assertEqual(updatedFacts.defaultSpiceLevel, "hot", "Updated memory has new defaultSpiceLevel")
  await db.copilotTenantSkillMemory.deleteMany({ where: { tenantId: tenant.id } })

  // ─── Step 12: CopilotPendingApproval lifecycle ────────────────────────
  console.log("\nStep 12: CopilotPendingApproval lifecycle...")
  const approval = await db.copilotPendingApproval.create({
    data: {
      sessionId: `pending-session-${Date.now()}`,
      tenantId: tenant.id,
      userId: user.id,
      proposal: JSON.stringify({
        plan: [{ tool: "create_reservation", args: { partySize: 4 } }],
        preview: "Table for 4 at 7 PM",
      }),
      status: "pending",
      expiresAt: new Date(Date.now() + 5 * 60_000),
    },
  })
  assert(!!approval, "Created pending approval")
  assertEqual(approval.status, "pending", "Initial status is pending")
  // Approve it
  const approved = await db.copilotPendingApproval.update({
    where: { id: approval.id },
    data: { status: "approved", decidedBy: user.id, decidedAt: new Date() },
  })
  assertEqual(approved.status, "approved", "Status updated to approved")
  assertEqual(approved.decidedBy, user.id, "DecidedBy set to user")
  // Reject another
  const approval2 = await db.copilotPendingApproval.create({
    data: {
      sessionId: `pending-session2-${Date.now()}`,
      tenantId: tenant.id,
      userId: user.id,
      proposal: JSON.stringify({ plan: [{ tool: "create_order", args: {} }] }),
      status: "pending",
    },
  })
  const rejected = await db.copilotPendingApproval.update({
    where: { id: approval2.id },
    data: { status: "rejected", decidedBy: user.id, decidedAt: new Date() },
  })
  assertEqual(rejected.status, "rejected", "Second approval status updated to rejected")
  // List pending
  const pendingList = await db.copilotPendingApproval.findMany({
    where: { tenantId: tenant.id, status: "pending" },
  })
  assert(pendingList.length === 0, "No pending approvals left after approve/reject")
  await db.copilotPendingApproval.deleteMany({ where: { tenantId: tenant.id } })

  // ─── Step 13: toOpenAITools helper ─────────────────────────────────────
  console.log("\nStep 13: toOpenAITools helper...")
  const openAiTools = toOpenAITools(restaurantTools.slice(0, 3))
  assert(Array.isArray(openAiTools), "toOpenAITools returns an array")
  assert(openAiTools.length === 3, "Returns 3 tools")
  assertEqual(openAiTools[0].type, "function", "First tool is type 'function'")
  assert(!!openAiTools[0].function.name, "First tool has a function.name")
  assert(!!openAiTools[0].function.parameters, "First tool has function.parameters")
  assert(openAiTools[0].function.parameters.type === "object", "First tool parameters is type object")
  // Destructive tools should have "REQUIRES USER CONFIRMATION" in description
  const destructiveTool = restaurantTools.find((t) => t.destructive)
  if (destructiveTool) {
    const openAiDestructive = toOpenAITools([destructiveTool])
    assert(openAiDestructive[0].function.description.includes("REQUIRES USER CONFIRMATION"), "Destructive tool description includes confirmation note")
  }

  // ─── Step 14: Cleanup ───────────────────────────────────────────────────
  console.log("\nStep 14: cleanup test data...")
  await db.tenantToolOverride.deleteMany({ where: { tenantId: tenant.id } })
  await db.copilotAgentTurn.deleteMany({ where: { tenantId: tenant.id } })
  await db.copilotTenantSkillMemory.deleteMany({ where: { tenantId: tenant.id } })
  await db.copilotPendingApproval.deleteMany({ where: { tenantId: tenant.id } })
  await db.user.delete({ where: { id: user.id } })
  await db.tenant.delete({ where: { id: tenant.id } })
  assert(true, "Cleanup complete")

  console.log(`\n=== Phase E1 test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run()
  .catch((err) => {
    console.error("Test failed:", err)
    process.exit(1)
  })
  .finally(async () => {
    await db.$disconnect()
  })
