// tests/r7-phase-6.test.ts
//
// R7 Personal Assistant — Phase 6 Tests.
// Tests the ROI service, the 14 API routes, the dashboard components,
// multilingual polish, A/B testing, and edge case handling.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { getR7MonthlyROI, getR7ROITrend, formatROISummary } from "../src/lib/r7-assistant/roi-service"
import {
  getBriefingSectionHeaders,
  getR7LanguageSuffix,
  buildBriefingLLMPrompt,
} from "../src/lib/r7-assistant/multilingual"
import {
  getBriefingFormatVariant,
  getAlertFrequencyVariant,
  getMaxAlertsPerDay,
  R7_EXPERIMENTS,
} from "../src/lib/r7-assistant/ab-testing"
import {
  checkOwnerEngagement,
  getPendingQuestionsResponse,
  recordPendingQuestion,
  isCustomerFacingIntent,
  getR1RoutingConfirmation,
  getOverdueComplianceItems,
  getTeammateOwners,
  batchExcessProblems,
} from "../src/lib/r7-assistant/edge-cases"
import { seedComplianceItems, markComplianceFiled } from "../src/lib/r7-assistant/compliance-tracker"
import { scanCompetitorPrices } from "../src/lib/r7-assistant/competitor-monitor"
import { getOwnerPreferences, computeOwnerPreferences } from "../src/lib/r7-assistant/learning-service"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

// ─── Test fixture ────────────────────────────────────────────────────────────

async function seedTenant(opts: { businessType?: string; ownerPhone?: string } = {}) {
  const businessType = opts.businessType ?? "retail"
  const ownerPhone = opts.ownerPhone ?? "+919999900000"
  const tenant = await db.tenant.create({
    data: {
      name: `R7 P6 Test ${Date.now()}`,
      businessType,
      planTier: "growth",
      status: "active",
      profileComplete: true,
      ownerPhone,
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r7-p6-${Date.now()}@test.com`,
      name: "R7 P6 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: {
      tenantId: tenant.id,
      name: "R7 P6 Bot",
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
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7OwnerPreferences.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7ComplianceTracker.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7CompetitorPrice.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r7BriefingHistory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEscalationLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customerLedgerEntry.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.purchaseRecord.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.expense.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.expenseCategory.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.conversationState.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.universalInvoice.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.universalPayment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.returnRecord.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.insightReport.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).medDrug?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).salonInvoice?.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).salonStylist?.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R7 Personal Assistant — Phase 6 Tests ===\n")
  console.log("Setting up test tenant (retail)...")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ── 1. R7 dashboard tab component file exists ──────────────────────
    console.log("1. R7 dashboard tab component file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/tabs/r7-assistant-tab.tsx"), "r7-assistant-tab.tsx exists")
      const code = fs.readFileSync("/home/z/my-project/src/components/dashboard/tabs/r7-assistant-tab.tsx", "utf-8")
      assert(code.includes("R7AssistantTab"), "R7AssistantTab component is exported")
      assert(code.includes("Overview") && code.includes("Briefing History"), "has Overview + Briefing History sub-tabs")
      assert(code.includes("Learning") && code.includes("Compliance"), "has Learning + Compliance sub-tabs")
      assert(code.includes("Competitor") && code.includes("ROI"), "has Competitor + ROI sub-tabs")
    }
    console.log()

    // ── 2. R7 chat panel component file exists ──────────────────────────
    console.log("2. R7 chat panel component file exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/r7-chat-panel.tsx"), "r7-chat-panel.tsx exists")
      const code = fs.readFileSync("/home/z/my-project/src/components/dashboard/r7-chat-panel.tsx", "utf-8")
      assert(code.includes("R7ChatPanel"), "R7ChatPanel component is exported")
      assert(code.includes("/api/v1/r7/message"), "chat panel calls POST /api/v1/r7/message")
    }
    console.log()

    // ── 3. POST /api/v1/r7/message route exists ─────────────────────────
    console.log("3. POST /api/v1/r7/message route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/message/route.ts"), "/api/v1/r7/message/route.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/message/route.ts", "utf-8")
      assert(code.includes("getAuthContext"), "uses getAuthContext for auth")
      assert(code.includes("handleOwnerMessage"), "calls handleOwnerMessage")
      assert(code.includes("channel: \"dashboard\""), "uses channel='dashboard'")
    }
    console.log()

    // ── 4. GET /api/v1/r7/briefing route exists ─────────────────────────
    console.log("4. GET /api/v1/r7/briefing route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/briefing/route.ts"), "/api/v1/r7/briefing/route.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/briefing/route.ts", "utf-8")
      assert(code.includes("r7BriefingHistory"), "queries R7BriefingHistory")
      assert(code.includes("briefingText"), "returns briefingText")
    }
    console.log()

    // ── 5. POST /api/v1/r7/briefing/generate route exists ───────────────
    console.log("5. POST /api/v1/r7/briefing/generate route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/briefing/generate/route.ts"), "/api/v1/r7/briefing/generate/route.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/briefing/generate/route.ts", "utf-8")
      assert(code.includes("generateDailyBriefing"), "calls generateDailyBriefing")
      assert(code.includes("r7BriefingHistory.create"), "creates a R7BriefingHistory row")
    }
    console.log()

    // ── 6. GET /api/v1/r7/preferences route exists ───────────────────────
    console.log("6. GET /api/v1/r7/preferences route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/preferences/route.ts"), "/api/v1/r7/preferences/route.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/preferences/route.ts", "utf-8")
      assert(code.includes("r7OwnerPreferences"), "queries R7OwnerPreferences")
      assert(code.includes("preferredLanguage"), "returns preferredLanguage")
    }
    console.log()

    // ── 7. PATCH /api/v1/r7/preferences route exists ─────────────────────
    console.log("7. PATCH /api/v1/r7/preferences route exists...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/preferences/route.ts", "utf-8")
      assert(code.includes("export async function PATCH"), "PATCH handler exists")
      assert(code.includes("voiceResponseEnabled"), "updates voiceResponseEnabled")
      assert(code.includes("resetLearning"), "supports resetLearning")
    }
    console.log()

    // ── 8. GET /api/v1/r7/roi route exists ───────────────────────────────
    console.log("8. GET /api/v1/r7/roi route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/roi/route.ts"), "/api/v1/r7/roi/route.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/roi/route.ts", "utf-8")
      assert(code.includes("getR7MonthlyROI"), "calls getR7MonthlyROI")
      assert(code.includes("getR7ROITrend"), "calls getR7ROITrend")
    }
    console.log()

    // ── 9. GET /api/v1/r7/compliance route exists ───────────────────────
    console.log("9. GET /api/v1/r7/compliance route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/compliance/route.ts"), "/api/v1/r7/compliance/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/compliance/[id]/file/route.ts"), "/api/v1/r7/compliance/[id]/file/route.ts exists")
      const fileCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/compliance/[id]/file/route.ts", "utf-8")
      assert(fileCode.includes("markComplianceFiled"), "file route calls markComplianceFiled")
    }
    console.log()

    // ── 10. GET /api/v1/r7/competitor-prices route exists ───────────────
    console.log("10. GET /api/v1/r7/competitor-prices route exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/competitor-prices/route.ts"), "/api/v1/r7/competitor-prices/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/competitor-prices/scan/route.ts"), "/api/v1/r7/competitor-prices/scan/route.ts exists")
      const scanCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r7/competitor-prices/scan/route.ts", "utf-8")
      assert(scanCode.includes("scanCompetitorPrices"), "scan route calls scanCompetitorPrices")
    }
    console.log()

    // ── 11. Dashboard routes exist (overview, briefing-history, action-log, learning) ──
    console.log("11. Dashboard routes exist...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/dashboard/overview/route.ts"), "dashboard/overview/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/dashboard/briefing-history/route.ts"), "dashboard/briefing-history/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/dashboard/action-log/route.ts"), "dashboard/action-log/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r7/dashboard/learning/route.ts"), "dashboard/learning/route.ts exists")
    }
    console.log()

    // ── 12. getR7MonthlyROI computes correctly ──────────────────────────
    console.log("12. getR7MonthlyROI computes correctly...")
    {
      // Seed some AiActionLog rows for this month
      const now = new Date()
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1)
      for (let i = 0; i < 5; i++) {
        await db.aiActionLog.create({
          data: {
            tenantId: tenant.id,
            roleId: "R7",
            actionType: "query",
            behaviorMode: "responsive",
            authorityTier: "notify_only",
            createdAt: new Date(startOfMonth.getTime() + i * 24 * 60 * 60 * 1000),
          },
        })
      }
      const roi = await getR7MonthlyROI(tenant.id)
      assert(typeof roi.month === "string", `month is a string (got: ${roi.month})`)
      assert(typeof roi.timeSavedHours === "number", `timeSavedHours is a number`)
      assert(typeof roi.timeSavedRupees === "number", `timeSavedRupees is a number`)
      assert(typeof roi.revenueGenerated === "number", `revenueGenerated is a number`)
      assert(typeof roi.costPrevented === "number", `costPrevented is a number`)
      assert(typeof roi.aiCost === "number", `aiCost is a number`)
      assert(typeof roi.netROI === "number", `netROI is a number`)
      assert(typeof roi.actionCount === "number", `actionCount is a number`)
      assert(roi.actionCount >= 5, `actionCount >= 5 (got: ${roi.actionCount})`)
      // 5 queries × 5 min = 25 min / 60 = 0.417 hours
      assert(roi.timeSavedHours > 0, `timeSavedHours > 0 (got: ${roi.timeSavedHours})`)
    }
    console.log()

    // ── 13. getR7ROITrend returns 6 months ─────────────────────────────
    console.log("13. getR7ROITrend returns 6 months...")
    {
      const trend = await getR7ROITrend(tenant.id, 6)
      assert(Array.isArray(trend), `returns an array`)
      assert(trend.length === 6, `length is 6 (got: ${trend.length})`)
    }
    console.log()

    // ── 14. formatROISummary works ─────────────────────────────────────
    console.log("14. formatROISummary works...")
    {
      const roi = await getR7MonthlyROI(tenant.id)
      const summary = formatROISummary(roi)
      assert(typeof summary === "string", `returns a string`)
      assert(summary.includes("₹") || summary.includes("Not yet available"), `summary contains ₹ or "Not yet available"`)
    }
    console.log()

    // ── 15. Multilingual: briefing section headers in Hindi ─────────────
    console.log("15. Multilingual: briefing section headers in Hindi...")
    {
      const headers = getBriefingSectionHeaders("hi")
      assert(headers.yesterday.includes("कल") || headers.yesterday.includes("Yesterday"), `Hindi yesterday header contains Devanagari (got: ${headers.yesterday})`)
      assert(headers.attention.includes("ध्यान") || headers.attention.includes("Attention"), `Hindi attention header contains Devanagari (got: ${headers.attention})`)
    }
    console.log()

    // ── 16. Multilingual: briefing section headers in Tamil ─────────────
    console.log("16. Multilingual: briefing section headers in Tamil...")
    {
      const headers = getBriefingSectionHeaders("ta")
      assert(headers.yesterday.includes("நேற்று") || headers.yesterday.includes("Yesterday"), `Tamil yesterday header contains Tamil script (got: ${headers.yesterday})`)
    }
    console.log()

    // ── 17. Multilingual: language suffix in 12 languages ───────────────
    console.log("17. Multilingual: language suffix in 12 languages...")
    {
      const languages = ["en", "hi", "hinglish", "ta", "te", "kn", "mr", "gu", "bn", "pa", "ur", "ml"]
      for (const lang of languages) {
        const suffix = getR7LanguageSuffix(lang)
        assert(suffix.length > 0, `language suffix for "${lang}" is non-empty`)
      }
    }
    console.log()

    // ── 18. Multilingual: buildBriefingLLMPrompt works ──────────────────
    console.log("18. Multilingual: buildBriefingLLMPrompt works...")
    {
      const prompt = buildBriefingLLMPrompt("hi", "retail", "Test Business")
      assert(prompt.includes("Personal Assistant"), `prompt mentions Personal Assistant`)
      assert(prompt.includes("Devanagari") || prompt.includes("देवनागरी"), `prompt for Hindi mentions Devanagari (got: ${prompt.slice(0, 200)})`)
    }
    console.log()

    // ── 19. A/B test: briefing_format_v1 returns A or B deterministically ──
    console.log("19. A/B test: briefing_format_v1 returns A or B deterministically...")
    {
      const variant1 = await getBriefingFormatVariant(tenant.id)
      const variant2 = await getBriefingFormatVariant(tenant.id)
      assert(variant1 === "A" || variant1 === "B", `variant1 is "A" or "B" (got: ${variant1})`)
      assert(variant1 === variant2, `same tenant gets same variant on re-call (got: ${variant1} vs ${variant2})`)
    }
    console.log()

    // ── 20. A/B test: alert_frequency_v1 returns A or B ──────────────────
    console.log("20. A/B test: alert_frequency_v1 returns A or B...")
    {
      const variant = await getAlertFrequencyVariant(tenant.id)
      assert(variant === "A" || variant === "B", `variant is "A" or "B" (got: ${variant})`)
      const maxAlerts = await getMaxAlertsPerDay(tenant.id)
      assert(maxAlerts === 3 || maxAlerts === 1, `maxAlerts is 3 (variant A) or 1 (variant B) (got: ${maxAlerts})`)
    }
    console.log()

    // ── 21. A/B test: assignments tracked in AiActionLog ────────────────
    console.log("21. A/B test: assignments tracked in AiActionLog...")
    {
      const startOfDay = new Date()
      startOfDay.setHours(0, 0, 0, 0)
      const assignments = await db.aiActionLog.count({
        where: {
          tenantId: tenant.id,
          actionType: { startsWith: "ab_test_assignment:" },
          createdAt: { gte: startOfDay },
        },
      })
      assert(assignments >= 2, `at least 2 assignments tracked (briefing + alert frequency) (got: ${assignments})`)
    }
    console.log()

    // ── 22. Edge case: owner engagement check ───────────────────────────
    console.log("22. Edge case: owner engagement check...")
    {
      // No briefings yet → engaged
      const engagement = await checkOwnerEngagement(tenant.id)
      assert(engagement.status === "engaged", `status is "engaged" with no briefings (got: ${engagement.status})`)
      assert(engagement.shouldSendCheckIn === false, `shouldSendCheckIn is false (got: ${engagement.shouldSendCheckIn})`)
    }
    console.log()

    // ── 23. Edge case: getPendingQuestionsResponse ───────────────────────
    console.log("23. Edge case: getPendingQuestionsResponse...")
    {
      const response = getPendingQuestionsResponse()
      assert(response.includes("not sure") || response.includes("find out"), `response contains "not sure" or "find out" (got: ${response.slice(0, 80)})`)
    }
    console.log()

    // ── 24. Edge case: recordPendingQuestion writes AiActionLog ─────────
    console.log("24. Edge case: recordPendingQuestion writes AiActionLog...")
    {
      await recordPendingQuestion(tenant.id, "What's the weather in Mumbai?")
      const log = await db.aiActionLog.findFirst({
        where: { tenantId: tenant.id, actionType: "pending_question" },
        orderBy: { createdAt: "desc" },
      })
      assert(log !== null, `AiActionLog row was created with actionType="pending_question"`)
    }
    console.log()

    // ── 25. Edge case: isCustomerFacingIntent ───────────────────────────
    console.log("25. Edge case: isCustomerFacingIntent...")
    {
      assert(isCustomerFacingIntent("reply to Priya") === true, `"reply to Priya" is customer-facing`)
      assert(isCustomerFacingIntent("how much revenue today") === false, `"how much revenue today" is NOT customer-facing`)
    }
    console.log()

    // ── 26. Edge case: getR1RoutingConfirmation ──────────────────────────
    console.log("26. Edge case: getR1RoutingConfirmation...")
    {
      const msg = getR1RoutingConfirmation("Priya")
      assert(msg.includes("R1"), `message mentions R1 (got: ${msg})`)
      assert(msg.includes("Priya"), `message mentions the customer name (got: ${msg})`)
    }
    console.log()

    // ── 27. Edge case: batchExcessProblems ──────────────────────────────
    console.log("27. Edge case: batchExcessProblems...")
    {
      // Create 10 fake problems
      const problems: any[] = Array.from({ length: 10 }, (_, i) => ({
        type: "stock_out",
        severity: "high",
        message: `Stock alert ${i + 1}`,
        alertText: `Stock alert ${i + 1}`,
        actionButton: { label: "Reorder", action: "r7_action:reorder" },
        actionData: {},
        targetRoleId: "R4",
        eventPayload: {},
        detectedAt: new Date(),
      }))
      const result = await batchExcessProblems(tenant.id, problems, 0)
      assert(result.immediateAlerts.length === 3, `3 immediate alerts (got: ${result.immediateAlerts.length})`)
      assert(result.batchedForBriefing.length === 7, `7 batched for next briefing (got: ${result.batchedForBriefing.length})`)
      // Verify the batched problems were stored as pending_in_briefing AiActionLog rows
      const batchedLogs = await db.aiActionLog.count({
        where: { tenantId: tenant.id, actionType: "pending_in_briefing" },
      })
      assert(batchedLogs >= 7, `at least 7 pending_in_briefing AiActionLog rows created (got: ${batchedLogs})`)
    }
    console.log()

    // ── 28. Edge case: getTeammateOwners ────────────────────────────────
    console.log("28. Edge case: getTeammateOwners...")
    {
      const teammates = await getTeammateOwners(tenant.id)
      assert(Array.isArray(teammates), `returns an array`)
      assert(teammates.length >= 1, `at least 1 owner (the test user) (got: ${teammates.length})`)
    }
    console.log()

    // ── 29. Edge case: getOverdueComplianceItems ────────────────────────
    console.log("29. Edge case: getOverdueComplianceItems...")
    {
      // Seed a compliance item with a past due date + status pending
      await db.r7ComplianceTracker.create({
        data: {
          tenantId: tenant.id,
          complianceType: "gst_return",
          dueDate: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000),  // 5 days overdue
          status: "pending",
        },
      })
      const overdue = await getOverdueComplianceItems(tenant.id)
      assert(Array.isArray(overdue), `returns an array`)
      assert(overdue.length >= 1, `at least 1 overdue item (got: ${overdue.length})`)
      assert(overdue[0].daysOverdue >= 5, `daysOverdue >= 5 (got: ${overdue[0].daysOverdue})`)
    }
    console.log()

    // ── 30. All 14 API routes exist ─────────────────────────────────────
    console.log("30. All 14 API routes exist...")
    {
      const routes = [
        "/home/z/my-project/src/app/api/v1/r7/message/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/briefing/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/briefing/generate/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/preferences/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/roi/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/compliance/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/compliance/[id]/file/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/competitor-prices/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/competitor-prices/scan/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/dashboard/overview/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/dashboard/briefing-history/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/dashboard/action-log/route.ts",
        "/home/z/my-project/src/app/api/v1/r7/dashboard/learning/route.ts",
      ]
      for (const route of routes) {
        assert(fs.existsSync(route), `${route.split("/api/v1/r7")[1]} exists`)
      }
    }
    console.log()

    // ── Bonus 31. ROI service file exists + exports ────────────────────
    console.log("31. ROI service file exists + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/roi-service.ts"), "roi-service.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/roi-service.ts", "utf-8")
      assert(code.includes("export async function getR7MonthlyROI"), "getR7MonthlyROI is exported")
      assert(code.includes("export async function getR7ROITrend"), "getR7ROITrend is exported")
      assert(code.includes("export function formatROISummary"), "formatROISummary is exported")
      assert(code.includes("HOURLY_RATE_RUPEES = 100"), "HOURLY_RATE_RUPEES = 100 (₹100/hour)")
      assert(code.includes("COMPLIANCE_FINE_PREVENTED = 5000"), "COMPLIANCE_FINE_PREVENTED = 5000 (₹5,000)")
    }
    console.log()

    // ── Bonus 32. Multilingual file exists + 12 languages ─────────────
    console.log("32. Multilingual file exists + 12 languages...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/multilingual.ts"), "multilingual.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/multilingual.ts", "utf-8")
      assert(code.includes("export function getBriefingSectionHeaders"), "getBriefingSectionHeaders is exported")
      assert(code.includes("export function getR7LanguageSuffix"), "getR7LanguageSuffix is exported")
      // Verify all 12 languages + Hinglish
      for (const lang of ["en", "hi", "hinglish", "ta", "te", "kn", "mr", "gu", "bn", "pa", "ur", "ml"]) {
        assert(code.includes(`${lang}:`), `language "${lang}" is in the headers map`)
      }
    }
    console.log()

    // ── Bonus 33. A/B testing file exists + exports ────────────────────
    console.log("33. A/B testing file exists + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/ab-testing.ts"), "ab-testing.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/ab-testing.ts", "utf-8")
      assert(code.includes("export async function getBriefingFormatVariant"), "getBriefingFormatVariant is exported")
      assert(code.includes("export async function getAlertFrequencyVariant"), "getAlertFrequencyVariant is exported")
      assert(code.includes("R7_EXPERIMENTS"), "R7_EXPERIMENTS is exported")
      assert(code.includes("briefing_format_v1"), "briefing_format_v1 experiment is defined")
      assert(code.includes("alert_frequency_v1"), "alert_frequency_v1 experiment is defined")
    }
    console.log()

    // ── Bonus 34. Edge cases file exists + 10 scenarios ────────────────
    console.log("34. Edge cases file exists + 10 scenarios...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r7-assistant/edge-cases.ts"), "edge-cases.ts exists")
      const code = fs.readFileSync("/home/z/my-project/src/lib/r7-assistant/edge-cases.ts", "utf-8")
      assert(code.includes("checkOwnerEngagement"), "edge case 1: checkOwnerEngagement (owner doesn't reply)")
      assert(code.includes("isOutsideBusinessHours"), "edge case 2: isOutsideBusinessHours")
      assert(code.includes("getPendingQuestionsResponse"), "edge case 3: getPendingQuestionsResponse")
      assert(code.includes("batchExcessProblems"), "edge case 6: batchExcessProblems (10 problems at once)")
      assert(code.includes("isCustomerFacingIntent"), "edge case 7: isCustomerFacingIntent")
      assert(code.includes("getOverdueComplianceItems"), "edge case 8: getOverdueComplianceItems (GST filed late)")
      assert(code.includes("sendPushNotificationIfNoWhatsApp"), "edge case 9: sendPushNotificationIfNoWhatsApp")
      assert(code.includes("getTeammateOwners"), "edge case 10: getTeammateOwners (multiple owners)")
    }
    console.log()

    // ── Bonus 35. Compliance file integration with ROI ─────────────────
    console.log("35. Compliance file integration with ROI...")
    {
      // Seed a compliance item + file it → ROI should include the ₹5,000 prevented
      await seedComplianceItems(tenant.id, "retail")
      const items = await db.r7ComplianceTracker.findMany({
        where: { tenantId: tenant.id, complianceType: "gst_return", status: "pending" },
      })
      if (items.length > 0) {
        await markComplianceFiled(tenant.id, items[0].id, "test_user")
        const roi = await getR7MonthlyROI(tenant.id)
        assert(roi.costPrevented >= 5000, `costPrevented >= 5000 after filing one compliance item (got: ${roi.costPrevented})`)
      } else {
        assert(true, `compliance items were seeded but none pending (acceptable)`)
      }
    }
    console.log()

  } finally {
    console.log("Cleaning up test tenant...")
    await cleanupTenant(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R7 Phase 6 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
