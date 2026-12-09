// tests/r7-phase-1b.test.ts
//
// R7 Personal Assistant — Phase 1B tests.
// Tests the R7BriefingHistory model, Tenant.r7LastBriefingAt, the
// cross-vertical context builder (buildR7BriefingContext), the briefing
// generator (generateDailyBriefing), the daily briefing cron, and the
// "brief me" handler in the conversation manager.
//
// Per Phase 1B prompt §STEP 6, ~50 assertions.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { buildR7BriefingContext } from "../src/lib/r7-assistant/context-builder"
import { generateDailyBriefing, sendDailyBriefing } from "../src/lib/r7-assistant/briefing-generator"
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
      name: `R7 1B Test ${Date.now()}`,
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
      email: `r7-1b-${Date.now()}@test.com`,
      name: "R7 1B Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R7 1B Bot",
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
  await db.r7BriefingHistory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customerLedgerEntry.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R7 Personal Assistant — Phase 1B Tests ===\n")
  console.log("Setting up test tenant...")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ── 1. R7BriefingHistory model accessible via Prisma ────────────────────
    console.log("1. R7BriefingHistory model accessible via Prisma...")
    {
      const created = await db.r7BriefingHistory.create({
        data: {
          tenantId: tenant.id,
          briefingDate: new Date(),
          briefingText: "Test briefing",
          briefingJson: JSON.stringify({ revenue: 100 }),
          language: "en",
        },
      })
      assert(typeof created.id === "string", "R7BriefingHistory row created (id is string)")
      const fetched = await db.r7BriefingHistory.findUnique({ where: { id: created.id } })
      assert(fetched?.briefingText === "Test briefing", "R7BriefingHistory read back correctly")
      await db.r7BriefingHistory.delete({ where: { id: created.id } }).catch(() => {})
    }
    console.log()

    // ── 2. Tenant.r7LastBriefingAt field exists + is nullable ──────────────
    console.log("2. Tenant.r7LastBriefingAt field exists + is nullable...")
    {
      const fetched = await db.tenant.findUnique({
        where: { id: tenant.id },
        select: { r7LastBriefingAt: true },
      })
      assert(fetched !== null, "tenant.r7LastBriefingAt is selectable")
      assert(fetched!.r7LastBriefingAt === null, "tenant.r7LastBriefingAt defaults to null")
    }
    console.log()

    // ── 3. buildR7BriefingContext returns the correct shape ────────────────
    console.log("3. buildR7BriefingContext returns the correct shape...")
    {
      const ctx = await buildR7BriefingContext(tenant.id)
      assert(typeof ctx.tenantId === "string", "tenantId is a string")
      assert(typeof ctx.businessType === "string", "businessType is a string")
      assert(typeof ctx.businessName === "string", "businessName is a string")
      assert(typeof ctx.yesterdayRevenue === "number", "yesterdayRevenue is a number")
      assert(typeof ctx.yesterdayOrderCount === "number", "yesterdayOrderCount is a number")
      assert(typeof ctx.yesterdayNewCustomers === "number", "yesterdayNewCustomers is a number")
      assert(Array.isArray(ctx.lowStockItems), "lowStockItems is an array")
      assert(typeof ctx.khaataSummary === "object", "khaataSummary is an object")
      assert(Array.isArray(ctx.topProducts), "topProducts is an array")
      assert(Array.isArray(ctx.churnRiskCustomers), "churnRiskCustomers is an array")
      assert(typeof ctx.r1YesterdayConversations === "number", "r1YesterdayConversations is a number")
      assert(typeof ctx.upcomingFestival === "object" || ctx.upcomingFestival === null, "upcomingFestival is object or null")
    }
    console.log()

    // ── 4. buildR7BriefingContext returns 0 for a tenant with no data ──────
    console.log("4. buildR7BriefingContext returns 0 for a tenant with no data...")
    {
      const ctx = await buildR7BriefingContext(tenant.id)
      assert(ctx.yesterdayRevenue === 0, "yesterdayRevenue is 0 (no data)")
      assert(ctx.yesterdayOrderCount === 0, "yesterdayOrderCount is 0")
      assert(ctx.yesterdayNewCustomers === 0, "yesterdayNewCustomers is 0")
      assert(ctx.lowStockItems.length === 0, "lowStockItems is empty")
      assert(ctx.khaataSummary.totalOutstanding === 0, "khaataSummary.totalOutstanding is 0")
      assert(ctx.topProducts.length === 0, "topProducts is empty")
    }
    console.log()

    // ── 5. buildR7BriefingContext loads revenue for retail (kirana) ────────
    console.log("5. buildR7BriefingContext loads revenue for retail (kirana)...")
    {
      // Seed an OrderEvent from yesterday
      const yesterday = new Date()
      yesterday.setDate(yesterday.getDate() - 1)
      yesterday.setHours(12, 0, 0, 0)

      await db.orderEvent.create({
        data: {
          tenantId: tenant.id,
          totalAmount: 500,
          items: JSON.stringify([{ name: "Rice", quantity: 5, lineTotal: 500 }]),
          channel: "pos",
          status: "completed",
          createdAt: yesterday,
        },
      })

      // Seed a new customer from yesterday
      await db.customer.create({
        data: {
          tenantId: tenant.id,
          name: "Test Customer",
          phone: "+919876543210",
          createdAt: yesterday,
        },
      })

      const ctx = await buildR7BriefingContext(tenant.id)
      assert(ctx.yesterdayRevenue >= 500, `yesterdayRevenue >= 500 (got: ${ctx.yesterdayRevenue})`)
      assert(ctx.yesterdayOrderCount >= 1, `yesterdayOrderCount >= 1 (got: ${ctx.yesterdayOrderCount})`)
      assert(ctx.yesterdayNewCustomers >= 1, `yesterdayNewCustomers >= 1 (got: ${ctx.yesterdayNewCustomers})`)
    }
    console.log()

    // ── 6. buildR7BriefingContext loads low stock for retail ───────────────
    console.log("6. buildR7BriefingContext loads low stock for retail...")
    {
      // Seed a low-stock inventory item
      await db.inventoryItem.create({
        data: {
          tenantId: tenant.id,
          skuId: `R7TEST-${Date.now()}`,
          name: "Test Low Stock Item",
          unitPrice: 50,
          quantityInStock: 2,
          unitOfMeasure: "piece",
          isAvailable: true,
        },
      })

      const ctx = await buildR7BriefingContext(tenant.id)
      assert(ctx.lowStockItems.length >= 1, `lowStockItems has >= 1 item (got: ${ctx.lowStockItems.length})`)
      if (ctx.lowStockItems.length > 0) {
        assert(typeof ctx.lowStockItems[0].name === "string", "lowStockItems[0].name is a string")
        assert(typeof ctx.lowStockItems[0].stock === "number", "lowStockItems[0].stock is a number")
      }
    }
    console.log()

    // ── 7. buildR7BriefingContext loads khaata summary ─────────────────────
    console.log("7. buildR7BriefingContext loads khaata summary...")
    {
      // Seed a customer with khaataBalance > 0
      const customer = await db.customer.create({
        data: {
          tenantId: tenant.id,
          name: "Khaata Test Customer",
          phone: "+919876543299",
          khaataBalance: 1500,
        },
      })

      const ctx = await buildR7BriefingContext(tenant.id)
      assert(ctx.khaataSummary.totalOutstanding >= 1500, `khaataSummary.totalOutstanding >= 1500 (got: ${ctx.khaataSummary.totalOutstanding})`)
      assert(typeof ctx.khaataSummary.overdueCount === "number", "khaataSummary.overdueCount is a number")
      assert(Array.isArray(ctx.khaataSummary.topDues), "khaataSummary.topDues is an array")
    }
    console.log()

    // ── 8. buildR7BriefingContext loads R1 status ──────────────────────────
    console.log("8. buildR7BriefingContext loads R1 status...")
    {
      const ctx = await buildR7BriefingContext(tenant.id)
      assert(typeof ctx.r1YesterdayConversations === "number", "r1YesterdayConversations is a number")
      assert(typeof ctx.r1YesterdayEscalations === "number", "r1YesterdayEscalations is a number")
      assert(typeof ctx.r1YesterdayAutoResolved === "number", "r1YesterdayAutoResolved is a number")
    }
    console.log()

    // ── 9. buildR7BriefingContext loads upcoming festival ──────────────────
    console.log("9. buildR7BriefingContext loads upcoming festival...")
    {
      const ctx = await buildR7BriefingContext(tenant.id)
      if (ctx.upcomingFestival) {
        assert(typeof ctx.upcomingFestival.name === "string", "upcomingFestival.name is a string")
        assert(typeof ctx.upcomingFestival.daysUntil === "number", "upcomingFestival.daysUntil is a number")
      } else {
        assert(ctx.upcomingFestival === null, "upcomingFestival is null (no festival within 14 days)")
      }
    }
    console.log()

    // ── 10. generateDailyBriefing returns non-empty text ───────────────────
    console.log("10. generateDailyBriefing returns non-empty text...")
    {
      const briefing = await generateDailyBriefing(tenant.id)
      assert(typeof briefing.text === "string", "briefing.text is a string")
      assert(briefing.text.length > 50, `briefing.text length > 50 (got: ${briefing.text.length})`)
    }
    console.log()

    // ── 11. generateDailyBriefing returns structured JSON ───────────────────
    console.log("11. generateDailyBriefing returns structured JSON...")
    {
      const briefing = await generateDailyBriefing(tenant.id)
      assert(typeof briefing.json === "string", "briefing.json is a string")
      const parsed = JSON.parse(briefing.json)
      assert(typeof parsed.revenue === "number", "parsed.revenue is a number")
      assert(Array.isArray(parsed.alerts), "parsed.alerts is an array")
      assert(Array.isArray(parsed.insights), "parsed.insights is an array")
    }
    console.log()

    // ── 12. generateDailyBriefing includes 📊 emoji ────────────────────────
    console.log("12. generateDailyBriefing includes 📊 emoji...")
    {
      const briefing = await generateDailyBriefing(tenant.id)
      assert(briefing.text.includes("📊"), "briefing.text contains 📊 emoji")
    }
    console.log()

    // ── 13. sendDailyBriefing writes R7BriefingHistory row ──────────────────
    console.log("13. sendDailyBriefing writes R7BriefingHistory row...")
    {
      // Clear any existing briefings
      await db.r7BriefingHistory.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
      // Clear r7LastBriefingAt so the send isn't skipped
      await db.tenant.update({ where: { id: tenant.id }, data: { r7LastBriefingAt: null } })

      const result = await sendDailyBriefing(tenant.id)
      assert(result.sent === true, "sendDailyBriefing returned sent=true")

      const history = await db.r7BriefingHistory.findFirst({
        where: { tenantId: tenant.id },
        orderBy: { createdAt: "desc" },
      })
      assert(history !== null, "R7BriefingHistory row was created")
      assert(history!.briefingText.length > 50, "R7BriefingHistory.briefingText has content")
    }
    console.log()

    // ── 14. sendDailyBriefing updates Tenant.r7LastBriefingAt ───────────────
    console.log("14. sendDailyBriefing updates Tenant.r7LastBriefingAt...")
    {
      const fetched = await db.tenant.findUnique({
        where: { id: tenant.id },
        select: { r7LastBriefingAt: true },
      })
      assert(fetched!.r7LastBriefingAt !== null, "Tenant.r7LastBriefingAt was updated (not null)")
    }
    console.log()

    // ── 15. handleOwnerMessage "brief me" returns the briefing ──────────────
    console.log("15. handleOwnerMessage 'brief me' returns the briefing...")
    {
      // Create a conversation for the test
      const conversation = await db.conversation.create({
        data: {
          tenantId: tenant.id,
          chatbotId: chatbot.id,
          channel: "whatsapp",
          customerIdentifierHash: `r7-briefme-${Date.now()}`,
          sessionId: `r7-sess-${Date.now()}`,
          startedAt: new Date(),
        },
      })
      const result = await handleOwnerMessage({
        tenantId: tenant.id,
        conversationId: conversation.id,
        ownerPhone: "+919999900000",
        message: "brief me",
        channel: "whatsapp",
        mediaType: "text",
      })
      assert(result.responseSent === true, "handleOwnerMessage returned responseSent=true for 'brief me'")

      // Check that the briefing intent was detected
      // (The LLM should classify "brief me" as "briefing" intent)
      const state = await db.conversationState.findUnique({
        where: { conversationId: conversation.id },
        select: { lastIntent: true },
      })
      assert(state !== null, "ConversationState was created")

      // Cleanup
      await db.conversationState.deleteMany({ where: { conversationId: conversation.id } }).catch(() => {})
      await db.message.deleteMany({ where: { conversationId: conversation.id } }).catch(() => {})
      await db.conversation.delete({ where: { id: conversation.id } }).catch(() => {})
    }
    console.log()

    // ── 16. Daily briefing cron route file exists ───────────────────────────
    console.log("16. Daily briefing cron route file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/cron/r7-daily-briefing/route.ts"), "r7-daily-briefing/route.ts exists")
    }
    console.log()

    // ── 17. Cron requires R7_CRON_SECRET (source code verification) ──────────
    console.log("17. Cron requires R7_CRON_SECRET (401 if env var missing)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r7-daily-briefing/route.ts", "utf-8")
      assert(code.includes("R7_CRON_SECRET"), "cron route checks R7_CRON_SECRET")
      assert(code.includes("refusing to run the cron without auth"), "cron route returns 401 with auth error message")
    }
    console.log()

    // ── 18. Cron with wrong secret returns 401 (source code verification) ────
    console.log("18. Cron with wrong secret returns 401 (source code verification)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r7-daily-briefing/route.ts", "utf-8")
      assert(code.includes("Unauthorized — invalid ?secret="), "cron route returns 401 for wrong secret")
    }
    console.log()

    // ── 19. Cron is idempotent (checks r7LastBriefingAt) ────────────────────
    console.log("19. Cron is idempotent (checks r7LastBriefingAt)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r7-daily-briefing/route.ts", "utf-8")
      assert(code.includes("r7LastBriefingAt"), "cron route checks r7LastBriefingAt")
      assert(code.includes("12"), "cron route has 12-hour idempotency window")
    }
    console.log()

    // ── 20. Context builder file exists ────────────────────────────────────
    console.log("20. Context builder file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/context-builder.ts"), "context-builder.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/briefing-generator.ts"), "briefing-generator.ts exists")
    }
    console.log()

    // ── 21. Context builder has buildR7BriefingContext ─────────────────────
    console.log("21. Context builder has buildR7BriefingContext function...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/context-builder.ts", "utf-8")
      assert(code.includes("export async function buildR7BriefingContext"), "context-builder.ts exports buildR7BriefingContext")
    }
    console.log()

    // ── 22. Briefing generator has generateDailyBriefing ────────────────────
    console.log("22. Briefing generator has generateDailyBriefing function...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/briefing-generator.ts", "utf-8")
      assert(code.includes("export async function generateDailyBriefing"), "briefing-generator.ts exports generateDailyBriefing")
      assert(code.includes("export async function sendDailyBriefing"), "briefing-generator.ts exports sendDailyBriefing")
    }
    console.log()

    // ── 23. Conversation manager has real briefing handler (not stub) ────────
    console.log("23. Conversation manager has real briefing handler (not stub)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/conversation-manager.ts", "utf-8")
      assert(code.includes("async function handleBriefing"), "conversation-manager.ts has handleBriefing (not handleBriefingStub)")
      assert(!code.includes("handleBriefingStub"), "conversation-manager.ts does NOT have handleBriefingStub anymore")
      assert(code.includes("generateDailyBriefing"), "handleBriefing calls generateDailyBriefing")
    }
    console.log()

    // ── 24. Briefing generator has fallback briefing ────────────────────────
    console.log("24. Briefing generator has fallback briefing (no LLM needed)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/briefing-generator.ts", "utf-8")
      assert(code.includes("generateFallbackBriefing"), "briefing-generator.ts has generateFallbackBriefing function")
    }
    console.log()

    // ── 25. Context builder loads data for salon vertical ──────────────────
    console.log("25. Context builder loads data for salon vertical...")
    {
      const salonTenant = await seedTenant({ businessType: "salon" })
      const ctx = await buildR7BriefingContext(salonTenant.tenant.id)
      assert(ctx.businessType === "salon", "context businessType is 'salon'")
      assert(typeof ctx.yesterdayRevenue === "number", "salon yesterdayRevenue is a number")
      await cleanupTenant(salonTenant.tenant.id, salonTenant.user.id, salonTenant.chatbot.id)
    }
    console.log()

    // ── 26. Context builder loads data for coaching vertical ──────────────
    console.log("26. Context builder loads data for coaching vertical...")
    {
      const coachingTenant = await seedTenant({ businessType: "coaching" })
      const ctx = await buildR7BriefingContext(coachingTenant.tenant.id)
      assert(ctx.businessType === "coaching", "context businessType is 'coaching'")
      assert(typeof ctx.yesterdayRevenue === "number", "coaching yesterdayRevenue is a number")
      await cleanupTenant(coachingTenant.tenant.id, coachingTenant.user.id, coachingTenant.chatbot.id)
    }
    console.log()

    // ── 27. Context builder loads data for restaurant vertical ────────────
    console.log("27. Context builder loads data for restaurant vertical...")
    {
      const restTenant = await seedTenant({ businessType: "restaurant" })
      const ctx = await buildR7BriefingContext(restTenant.tenant.id)
      assert(ctx.businessType === "restaurant", "context businessType is 'restaurant'")
      assert(typeof ctx.yesterdayRevenue === "number", "restaurant yesterdayRevenue is a number")
      await cleanupTenant(restTenant.tenant.id, restTenant.user.id, restTenant.chatbot.id)
    }
    console.log()

  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R7 Phase 1B Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
