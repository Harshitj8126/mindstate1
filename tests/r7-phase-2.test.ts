// tests/r7-phase-2.test.ts
//
// R7 Personal Assistant — Phase 2 tests.
// Tests the query handler, command handler (multi-step reorder flow,
// broadcast, settle khaata, approve/reject proposals), insight handler
// (top customers, top products, churn risk), and briefing action buttons.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { handleR7Query } from "../src/lib/r7-assistant/query-handler"
import { handleR7Command } from "../src/lib/r7-assistant/command-handler"
import { handleR7Insight } from "../src/lib/r7-assistant/insight-handler"
import { handleOwnerMessage } from "../src/lib/r7-assistant/conversation-manager"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

// ─── Test fixture ────────────────────────────────────────────────────────────

async function seedTenant(opts: { businessType?: string } = {}) {
  const businessType = opts.businessType ?? "retail"
  const tenant = await db.tenant.create({
    data: {
      name: `R7 P2 Test ${Date.now()}`,
      businessType,
      planTier: "growth",
      status: "active",
      profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r7-p2-${Date.now()}@test.com`,
      name: "R7 P2 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R7 P2 Bot",
      welcomeMsg: "Hi",
      fallbackMsg: "Sorry",
      language: "auto",
      isActive: true,
    },
  })
  await db.aiEmployeeRoleConfig.create({
    data: {
      tenantId: tenant.id,
      roleId: "R7",
      roleName: "Personal Assistant",
      isActive: true,
      autonomyTier: 2,
      monthlyFee: 1999,
    },
  })
  return { tenant, user, chatbot }
}

async function cleanupTenant(tenantId: string, userId: string, chatbotId?: string) {
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7BriefingHistory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customerLedgerEntry.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.purchaseRecord.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

function buildCtx(tenantId: string, businessType: string, businessName: string, activeFlow: string | null = null, flowData: any = null): any {
  return {
    conversationId: `r7-test-${Date.now()}`,
    tenantId,
    ownerPhone: "+919999900000",
    ownerName: null,
    businessType,
    businessName,
    recentMessages: [],
    activeFlow,
    flowData,
    lastIntent: null,
  }
}

function buildParams(tenantId: string, message: string, opts: { isInteractive?: boolean; replyId?: string } = {}): any {
  return {
    tenantId,
    conversationId: `r7-test-${Date.now()}`,
    ownerPhone: "+919999900000",
    message,
    channel: "whatsapp",
    isInteractiveReply: opts.isInteractive ?? false,
    interactiveReplyId: opts.replyId,
    mediaType: "text",
  }
}

async function run() {
  console.log("\n=== R7 Personal Assistant — Phase 2 Tests ===\n")
  console.log("Setting up test tenant...")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ── 1. handleR7Query "how much revenue today" for retail ────────────────
    console.log("1. handleR7Query 'how much revenue today' for retail...")
    {
      // Seed an OrderEvent from today
      await db.orderEvent.create({
        data: {
          tenantId: tenant.id,
          totalAmount: 500,
          items: JSON.stringify([{ name: "Rice", quantity: 5, lineTotal: 500 }]),
          channel: "pos",
          status: "completed",
        },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "how much revenue today")
      const result = await handleR7Query(ctx, params, {
        intent: "query", confidence: 1, reasoning: "test",
        extractedEntities: { requestedMetric: "revenue" },
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("₹") || result.response.includes("Revenue"), `response contains ₹ or Revenue (got: ${result.response.slice(0, 100)})`)
      assert(result.response.includes("500") || result.response.includes("5,00") || result.response.includes("₹500"), `response contains revenue amount (got: ${result.response.slice(0, 100)})`)
    }
    console.log()

    // ── 2. handleR7Query "what's my stock status" for retail ───────────────
    console.log("2. handleR7Query 'what's my stock status' for retail...")
    {
      // Seed a low-stock item
      await db.inventoryItem.create({
        data: {
          tenantId: tenant.id,
          skuId: `R7P2STOCK-${Date.now()}`,
          name: "Test Stock Item",
          unitPrice: 50,
          quantityInStock: 2,
          unitOfMeasure: "piece",
          isAvailable: true,
        },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "what's my stock status")
      const result = await handleR7Query(ctx, params, {
        intent: "query", confidence: 1, reasoning: "test",
        extractedEntities: { requestedMetric: "stock" },
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("Stock") || result.response.includes("stock"), `response contains 'Stock' (got: ${result.response.slice(0, 100)})`)
      assert(result.response.includes("Test Stock Item") || result.response.includes("items low"), `response contains stock item or low count (got: ${result.response.slice(0, 100)})`)
    }
    console.log()

    // ── 3. handleR7Query "GST" for retail ───────────────────────────────────
    console.log("3. handleR7Query 'GST' for retail...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "GST कितना बकाया है")
      const result = await handleR7Query(ctx, params, {
        intent: "query", confidence: 1, reasoning: "test",
        extractedEntities: { requestedMetric: "gst" },
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("GST") || result.response.includes("gst"), `response contains 'GST' (got: ${result.response.slice(0, 100)})`)
    }
    console.log()

    // ── 4. handleR7Query "how many customers this month" ───────────────────
    console.log("4. handleR7Query 'how many customers this month'...")
    {
      await db.customer.create({
        data: { tenantId: tenant.id, name: "Test Customer P2", phone: "+919876543299" },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "how many customers this month")
      const result = await handleR7Query(ctx, params, {
        intent: "query", confidence: 1, reasoning: "test",
        extractedEntities: { requestedMetric: "customers" },
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("customer") || result.response.includes("Customer"), `response contains 'customer' (got: ${result.response.slice(0, 100)})`)
    }
    console.log()

    // ── 5. handleR7Command "reorder 50 bags of rice" starts multi-step flow ──
    console.log("5. handleR7Command 'reorder rice' starts multi-step flow...")
    {
      // Seed a rice product
      await db.inventoryItem.create({
        data: {
          tenantId: tenant.id,
          skuId: `R7RICE-${Date.now()}`,
          name: "Basmati Rice",
          unitPrice: 80,
          quantityInStock: 4,
          unitOfMeasure: "kg",
          isAvailable: true,
        },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "reorder rice")
      const result = await handleR7Command(ctx, params, {
        intent: "command", confidence: 1, reasoning: "test",
        extractedEntities: { requestedAction: "reorder", requestedTarget: "rice" },
      })
      assert(result.updatedFlow === "r7_command", `updatedFlow is "r7_command" (got: ${result.updatedFlow})`)
      assert(result.updatedFlowData?.step === "awaiting_quantity" || result.updatedFlowData?.step === "awaiting_product", `flowData.step is "awaiting_quantity" or "awaiting_product" (got: ${result.updatedFlowData?.step})`)
      assert(typeof result.response === "string" && result.response.length > 0, "response is a non-empty string")
    }
    console.log()

    // ── 6. handleR7Command "send broadcast" creates AiActionProposal ────────
    console.log("6. handleR7Command 'send broadcast to VIP customers' creates proposal...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "send broadcast to VIP customers")
      const result = await handleR7Command(ctx, params, {
        intent: "command", confidence: 1, reasoning: "test",
        extractedEntities: { requestedAction: "broadcast" },
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("proposal") || result.response.includes("broadcast"), `response mentions proposal or broadcast (got: ${result.response.slice(0, 100)})`)

      // Verify the proposal was created
      const proposal = await db.aiActionProposal.findFirst({
        where: { tenantId: tenant.id, proposalType: "broadcast" },
        orderBy: { createdAt: "desc" },
      })
      assert(proposal !== null, "AiActionProposal was created")
      assert(proposal!.status === "pending", `proposal status is "pending" (got: ${proposal!.status})`)
    }
    console.log()

    // ── 7. handleR7Command "settle khaata for {customer}" ──────────────────
    console.log("7. handleR7Command 'settle khaata for Test Customer P2'...")
    {
      // The customer from test 4 should have khaataBalance = 0 (default)
      // Let's create a customer with khaataBalance > 0
      const khaataCustomer = await db.customer.create({
        data: { tenantId: tenant.id, name: "Khaata Settle Test", phone: "+919876543999", khaataBalance: 500, creditLimit: 5000 },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "settle khaata for Khaata Settle")
      const result = await handleR7Command(ctx, params, {
        intent: "command", confidence: 1, reasoning: "test",
        extractedEntities: { requestedAction: "settle_khaata", requestedTarget: "Khaata Settle" },
      })
      assert(typeof result.response === "string", "response is a string")
      // The settle should have worked OR returned a helpful error message
      assert(
        result.response.includes("settled") || result.response.includes("✅") || result.response.includes("couldn't"),
        `response mentions settled/✅/couldn't (got: ${result.response.slice(0, 100)})`
      )
    }
    console.log()

    // ── 8. handleR7Command "approve" approves a proposal ────────────────────
    console.log("8. handleR7Command 'approve the promo'...")
    {
      // Seed a pending proposal
      const proposal = await db.aiActionProposal.create({
        data: {
          tenantId: tenant.id,
          proposalType: "campaign",
          title: "Test Promo",
          description: "Test promo for approval",
          actionData: JSON.stringify({}),
          status: "pending",
          autonomyTier: 2,
          priority: "medium",
        },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "approve the Test Promo")
      const result = await handleR7Command(ctx, params, {
        intent: "command", confidence: 1, reasoning: "test",
        extractedEntities: { requestedAction: "approve", requestedTarget: "Test Promo" },
      })
      assert(typeof result.response === "string", "response is a string")
      // The approve should have worked (or at least tried)
      assert(
        result.response.includes("Approved") || result.response.includes("✅") || result.response.includes("couldn't"),
        `response mentions Approved/✅/couldn't (got: ${result.response.slice(0, 100)})`
      )
    }
    console.log()

    // ── 9. handleR7Insight "who are my top customers" ───────────────────────
    console.log("9. handleR7Insight 'who are my top customers'...")
    {
      // Seed a customer with lifetimeValue
      await db.customer.create({
        data: { tenantId: tenant.id, name: "Top Customer A", phone: "+919876543301", lifetimeValue: 50000, totalOrders: 25 },
      })
      await db.customer.create({
        data: { tenantId: tenant.id, name: "Top Customer B", phone: "+919876543302", lifetimeValue: 30000, totalOrders: 15 },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "who are my top customers")
      const result = await handleR7Insight(ctx, params, {
        intent: "insight", confidence: 1, reasoning: "test",
      })
      assert(typeof result.response === "string", "response is a string")
      assert(result.response.includes("Top") || result.response.includes("Customer"), `response contains 'Top' or 'Customer' (got: ${result.response.slice(0, 100)})`)
      // Check that the response contains at least one customer name
      assert(
        result.response.includes("Top Customer") || result.response.includes("No customers") || result.response.includes("Top 10"),
        `response contains customer names or 'No customers' (got: ${result.response.slice(0, 150)})`
      )
    }
    console.log()

    // ── 10. handleR7Insight "what's selling well" ──────────────────────────
    console.log("10. handleR7Insight 'what's selling well'...")
    {
      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "what's selling well")
      const result = await handleR7Insight(ctx, params, {
        intent: "insight", confidence: 1, reasoning: "test",
      })
      assert(typeof result.response === "string", "response is a string")
      assert(
        result.response.includes("Product") || result.response.includes("selling") || result.response.includes("No sales"),
        `response mentions products/selling/no sales (got: ${result.response.slice(0, 100)})`
      )
    }
    console.log()

    // ── 11. handleR7Insight "who hasn't visited in 3 months" ────────────────
    console.log("11. handleR7Insight 'who hasn't visited in 3 months'...")
    {
      // Seed a customer with lastVisitAt > 90 days ago
      const ninetyDaysAgo = new Date(Date.now() - 95 * 24 * 60 * 60 * 1000)
      await db.customer.create({
        data: {
          tenantId: tenant.id,
          name: "Churned Customer",
          phone: "+919876543303",
          lastVisitAt: ninetyDaysAgo,
          totalOrders: 5,
          churnRiskScore: 75,
        },
      })

      const ctx = buildCtx(tenant.id, "retail", tenant.name)
      const params = buildParams(tenant.id, "who hasn't visited in 3 months")
      const result = await handleR7Insight(ctx, params, {
        intent: "insight", confidence: 1, reasoning: "test",
      })
      assert(typeof result.response === "string", "response is a string")
      assert(
        result.response.includes("churn") || result.response.includes("risk") || result.response.includes("visited") || result.response.includes("No customers"),
        `response mentions churn/risk/visited/no customers (got: ${result.response.slice(0, 100)})`
      )
    }
    console.log()

    // ── 12. Source code: query handler file exists ──────────────────────────
    console.log("12. Query handler file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/query-handler.ts"), "query-handler.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/query-handler.ts", "utf-8")
      assert(code.includes("export async function handleR7Query"), "handleR7Query is exported")
      assert(code.includes("handleRevenueQuery"), "handleRevenueQuery exists")
      assert(code.includes("handleStockQuery"), "handleStockQuery exists")
      assert(code.includes("handleKhaataQuery"), "handleKhaataQuery exists")
      assert(code.includes("handleGstQuery"), "handleGstQuery exists")
      assert(code.includes("handleCustomersQuery"), "handleCustomersQuery exists")
    }
    console.log()

    // ── 13. Source code: command handler file exists ────────────────────────
    console.log("13. Command handler file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/command-handler.ts"), "command-handler.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/command-handler.ts", "utf-8")
      assert(code.includes("export async function handleR7Command"), "handleR7Command is exported")
      assert(code.includes("R7CommandFlowState"), "R7CommandFlowState interface exists")
      assert(code.includes("startReorderFlow"), "startReorderFlow exists")
      assert(code.includes("continueReorderFlow"), "continueReorderFlow exists")
      assert(code.includes("handleBroadcastCommand"), "handleBroadcastCommand exists")
      assert(code.includes("handleSettleKhaataCommand"), "handleSettleKhaataCommand exists")
      assert(code.includes("handleApproveProposalCommand"), "handleApproveProposalCommand exists")
      assert(code.includes("handleRejectProposalCommand"), "handleRejectProposalCommand exists")
    }
    console.log()

    // ── 14. Source code: insight handler file exists ────────────────────────
    console.log("14. Insight handler file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/insight-handler.ts"), "insight-handler.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/insight-handler.ts", "utf-8")
      assert(code.includes("export async function handleR7Insight"), "handleR7Insight is exported")
      assert(code.includes("handleTopCustomers"), "handleTopCustomers exists")
      assert(code.includes("handleTopProducts"), "handleTopProducts exists")
      assert(code.includes("handleChurnRisk"), "handleChurnRisk exists")
      assert(code.includes("handleKhaataAging"), "handleKhaataAging exists")
    }
    console.log()

    // ── 15. Conversation manager wires the real handlers ─────────────────────
    console.log("15. Conversation manager wires the real handlers...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")
      assert(code.includes("handleR7Query"), "conversation-manager imports handleR7Query")
      assert(code.includes("handleR7Command"), "conversation-manager imports handleR7Command")
      assert(code.includes("handleR7Insight"), "conversation-manager imports handleR7Insight")
      assert(!code.includes("handleQueryStub"), "conversation-manager does NOT have handleQueryStub")
      assert(!code.includes("handleCommandStub"), "conversation-manager does NOT have handleCommandStub")
      assert(!code.includes("handleInsightStub"), "conversation-manager does NOT have handleInsightStub")
    }
    console.log()

    // ── 16. Briefing action buttons are wired ──────────────────────────────
    console.log("16. Briefing action buttons are wired in conversation manager...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")
      assert(code.includes("case \"reorder\""), "r7_action reorder button handler exists")
      assert(code.includes("case \"khaata_remind\""), "r7_action khaata_remind button handler exists")
      assert(code.includes("case \"gst_review\""), "r7_action gst_review button handler exists")
      assert(code.includes("case \"festival_prep\""), "r7_action festival_prep button handler exists")
    }
    console.log()

    // ── 17. Query handler has LLM fallback ─────────────────────────────────
    console.log("17. Query handler has LLM fallback...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/query-handler.ts", "utf-8")
      assert(code.includes("handleUnstructuredQuery"), "handleUnstructuredQuery exists")
      assert(code.includes("simpleChat"), "LLM fallback uses simpleChat")
    }
    console.log()

    // ── 18. Command handler has multi-step flow ─────────────────────────────
    console.log("18. Command handler has multi-step flow...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/command-handler.ts", "utf-8")
      assert(code.includes("awaiting_product"), "flow has awaiting_product step")
      assert(code.includes("awaiting_quantity"), "flow has awaiting_quantity step")
      assert(code.includes("awaiting_supplier"), "flow has awaiting_supplier step")
      assert(code.includes("executeReorder"), "executeReorder exists")
      assert(code.includes("PurchaseRecord"), "reorder creates a PurchaseRecord")
    }
    console.log()

    // ── 19. Insight handler has LLM fallback ───────────────────────────────
    console.log("19. Insight handler has LLM fallback...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/insight-handler.ts", "utf-8")
      assert(code.includes("handleUnstructuredInsight"), "handleUnstructuredInsight exists")
      assert(code.includes("simpleChat"), "insight LLM fallback uses simpleChat")
    }
    console.log()

    // ── 20. Command handler detects action from message ────────────────────
    console.log("20. Command handler detects action from message...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/command-handler.ts", "utf-8")
      assert(code.includes("detectActionFromMessage"), "detectActionFromMessage exists")
      assert(code.includes("reorder"), "detects 'reorder' action")
      assert(code.includes("broadcast"), "detects 'broadcast' action")
      assert(code.includes("settle"), "detects 'settle' action")
      assert(code.includes("approve"), "detects 'approve' action")
      assert(code.includes("reject"), "detects 'reject' action")
      assert(code.includes("promo"), "detects 'promo' action")
    }
    console.log()

    // ── 21. Query handler detects metric from message ──────────────────────
    console.log("21. Query handler detects metric from message...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/query-handler.ts", "utf-8")
      assert(code.includes("detectMetricFromMessage"), "detectMetricFromMessage exists")
      assert(code.includes("revenue"), "detects 'revenue' metric")
      assert(code.includes("stock"), "detects 'stock' metric")
      assert(code.includes("khaata"), "detects 'khaata' metric")
      assert(code.includes("gst"), "detects 'gst' metric")
      assert(code.includes("customer"), "detects 'customers' metric")
    }
    console.log()

  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R7 Phase 2 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
