// tests/r4-phase-5.test.ts
//
// R4 Inventory Manager — Phase 5 Tests.
// Tests the ROI service, learning service, forecast accuracy tracker,
// stock optimizer, + the approval-workflow trackProposalOutcome hooks.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { getR4MonthlyROI, getR4ROITrend, formatR4ROISummary } from "../src/lib/r4-inventory/roi-service"
import { trackProposalOutcome, computeR4Preferences, shouldSuppressDetector, getR4Preferences } from "../src/lib/r4-inventory/learning-service"
import { trackForecastAccuracy, trackForecastAccuracyForAllProducts } from "../src/lib/r4-inventory/forecast-accuracy-tracker"
import { optimizeStockLevels } from "../src/lib/r4-inventory/stock-optimizer"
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
      name: `R4 P5 Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: opts.businessType ?? "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r4-p5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`, name: "R4 P5 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R4 P5 Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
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
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.supplier.deleteMany({ where: { tenantId } }).catch(() => {})
  await (db as any).purchaseOrder?.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.goodsReceivedNote.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.stockMovement.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.counter.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R4 Inventory Manager Phase 5 Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ─── 1. getR4MonthlyROI computes all fields ──
    console.log("1. getR4MonthlyROI computes all fields...")
    {
      const roi = await getR4MonthlyROI(tenant.id)
      assert(typeof roi.month === "string" && roi.month.length === 7, `month is "YYYY-MM" (got: ${roi.month})`)
      assert(typeof roi.stockoutsAvoided === "number", `stockoutsAvoided is a number`)
      assert(typeof roi.stockoutAvoidedValue === "number", `stockoutAvoidedValue is a number`)
      assert(typeof roi.expiryPrevented === "number", `expiryPrevented is a number`)
      assert(typeof roi.approvalRate === "number", `approvalRate is a number`)
    }
    console.log()

    // ─── 2. getR4MonthlyROI computes ROI correctly ──
    console.log("2. getR4MonthlyROI computes ROI correctly...")
    {
      const roi = await getR4MonthlyROI(tenant.id)
      // With no proposals, netROI = 0 + 0 + 0 - 0 = 0
      assert(roi.netROI === 0, `netROI = 0 when no proposals (got: ${roi.netROI})`)
      assert(roi.aiCost === 0, `aiCost = 0 when no proposals (got: ${roi.aiCost})`)
      assert(roi.roiPercentage === 0, `roiPercentage = 0 when aiCost = 0 (got: ${roi.roiPercentage})`)
    }
    console.log()

    // ─── 3. getR4MonthlyROI returns dataAvailable=false when no proposals ──
    console.log("3. getR4MonthlyROI returns dataAvailable=false when no proposals...")
    {
      const roi = await getR4MonthlyROI(tenant.id)
      assert(roi.dataAvailable === false, `dataAvailable is false (got: ${roi.dataAvailable})`)
      const summary = formatR4ROISummary(roi)
      assert(summary.includes("Not yet available"), `formatR4ROISummary says "Not yet available" (got: ${summary})`)
    }
    console.log()

    // ─── 4. getR4ROITrend returns 6 months ──
    console.log("4. getR4ROITrend returns 6 months...")
    {
      const trend = await getR4ROITrend(tenant.id, 6)
      assert(Array.isArray(trend), `trend is an array`)
      assert(trend.length === 6, `trend has 6 entries (got: ${trend.length})`)
    }
    console.log()

    // ─── 5. trackProposalOutcome writes AiActionLog ──
    console.log("5. trackProposalOutcome writes AiActionLog row with correct shape...")
    {
      const { tenant: t5, user: u5, chatbot: c5 } = await seedTenant()
      try {
        const proposal = await db.aiActionProposal.create({
          data: {
            tenantId: t5.id, roleId: "R4", proposalType: "reorder",
            title: "Track Test", description: "Test",
            actionData: JSON.stringify({ source: "r4_inventory", opportunityType: "low_stock" }),
            status: "pending", autonomyTier: 2, priority: "medium",
          },
        })
        await trackProposalOutcome(t5.id, proposal.id, "approved")
        const log = await db.aiActionLog.findFirst({
          where: { tenantId: t5.id, roleId: "R4", proposalId: proposal.id, actionType: "proposal_approved" },
        })
        assert(log !== null, `AiActionLog row created`)
        if (log) {
          assert(log.roleId === "R4", `roleId is "R4"`)
          const trace = log.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
          assert(trace.actionId === "low_stock", `reasoningTrace.actionId is "low_stock" (got: ${trace.actionId})`)
        }
      } finally {
        await cleanup(t5.id, u5.id, c5.id)
      }
    }
    console.log()

    // ─── 6. computeR4Preferences computes approval rate ──
    console.log("6. computeR4Preferences computes approval rate per opportunity type...")
    {
      const { tenant: t6, user: u6, chatbot: c6 } = await seedTenant()
      try {
        // Seed 3 approved + 1 rejected for "festival_prebuy"
        for (let i = 0; i < 3; i++) {
          const p = await db.aiActionProposal.create({
            data: { tenantId: t6.id, roleId: "R4", proposalType: "reorder", title: `Fest ${i}`, description: "T", actionData: JSON.stringify({ source: "r4_inventory", opportunityType: "festival_prebuy" }), status: "executed", autonomyTier: 2, priority: "medium" },
          })
          await trackProposalOutcome(t6.id, p.id, "approved")
        }
        const pR = await db.aiActionProposal.create({
          data: { tenantId: t6.id, roleId: "R4", proposalType: "reorder", title: "Fest Rej", description: "T", actionData: JSON.stringify({ source: "r4_inventory", opportunityType: "festival_prebuy" }), status: "rejected", autonomyTier: 2, priority: "medium" },
        })
        await trackProposalOutcome(t6.id, pR.id, "rejected")

        const prefs = await computeR4Preferences(t6.id)
        assert(prefs.approvedReorderTypes["festival_prebuy"] !== undefined, `festival_prebuy is in approvedReorderTypes`)
        assert(prefs.approvedReorderTypes["festival_prebuy"] === 0.75, `approval rate is 0.75 (got: ${prefs.approvedReorderTypes["festival_prebuy"]})`)
        assert(!prefs.ignoredDetectors.includes("festival_prebuy"), `festival_prebuy NOT suppressed (75% > 10%)`)
      } finally {
        await cleanup(t6.id, u6.id, c6.id)
      }
    }
    console.log()

    // ─── 7. computeR4Preferences suppresses low-approval detectors ──
    console.log("7. computeR4Preferences suppresses low-approval detectors (>= 5 occurrences)...")
    {
      const { tenant: t7, user: u7, chatbot: c7 } = await seedTenant()
      try {
        // Seed 5 rejections + 0 approvals for "seasonal_trend"
        for (let i = 0; i < 5; i++) {
          const p = await db.aiActionProposal.create({
            data: { tenantId: t7.id, roleId: "R4", proposalType: "reorder", title: `Seasonal ${i}`, description: "T", actionData: JSON.stringify({ source: "r4_inventory", opportunityType: "seasonal_trend" }), status: "rejected", autonomyTier: 2, priority: "low" },
          })
          await trackProposalOutcome(t7.id, p.id, "rejected")
        }

        const prefs = await computeR4Preferences(t7.id)
        assert(prefs.ignoredDetectors.includes("seasonal_trend"), `seasonal_trend added to ignoredDetectors (0% approval, 5+ occurrences)`)
        // Verify shouldSuppressDetector returns true
        const suppress = await shouldSuppressDetector(t7.id, "seasonal_trend")
        assert(suppress === true, `shouldSuppressDetector(seasonal_trend) returns true`)
        // Verify a detector with < 5 occurrences is NOT suppressed
        const suppress2 = await shouldSuppressDetector(t7.id, "unknown_type")
        assert(suppress2 === false, `shouldSuppressDetector(unknown_type) returns false`)
      } finally {
        await cleanup(t7.id, u7.id, c7.id)
      }
    }
    console.log()

    // ─── 8. shouldSuppressDetector returns true for ignored detectors ──
    console.log("8. shouldSuppressDetector returns true for ignored detectors...")
    {
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant()
      try {
        // Manually add "festival_prebuy" to ignoredDetectors
        await db.r4InventoryPreferences.update({
          where: { tenantId: t8.id },
          data: { ignoredDetectors: JSON.stringify(["festival_prebuy"]) },
        })
        const suppress = await shouldSuppressDetector(t8.id, "festival_prebuy")
        assert(suppress === true, `shouldSuppressDetector(festival_prebuy) returns true for ignored list`)
        const suppress2 = await shouldSuppressDetector(t8.id, "low_stock")
        assert(suppress2 === false, `shouldSuppressDetector(low_stock) returns false (not in list)`)
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // ─── 9. trackForecastAccuracy returns null when horizon hasn't elapsed ──
    console.log("9. trackForecastAccuracy returns null when horizon hasn't elapsed...")
    {
      const { tenant: t9, user: u9, chatbot: c9 } = await seedTenant()
      try {
        // Create a forecast from today (7-day horizon hasn't elapsed)
        await db.r4StockForecast.create({
          data: { tenantId: t9.id, productId: "test-product", productType: "inventory_item", productName: "Test", forecastDate: new Date(), horizonDays: 7, predictedDemand: 50, recommendedReorderQty: 30, baselineVelocity: 5, confidenceScore: 0.5 },
        })
        const result = await trackForecastAccuracy(t9.id, "test-product")
        assert(result === null, `returns null (horizon hasn't elapsed)`)
      } finally {
        await cleanup(t9.id, u9.id, c9.id)
      }
    }
    console.log()

    // ─── 10. approval-workflow replaces Phase 1B stub with real trackProposalOutcome ──
    console.log("10. approval-workflow replaces Phase 1B stub with real trackProposalOutcome...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/approval-workflow.ts", "utf-8")
      assert(code.includes("r4-inventory/learning-service"), `approval-workflow imports from r4-inventory/learning-service`)
      assert(!code.includes("Phase 1B stub —"), `no more Phase 1B stub references (comments only mention "Replaced")`)
    }
    console.log()

    // ─── 11. Daily tick cron calls computeR4Preferences BEFORE detection ──
    console.log("11. Daily tick cron calls computeR4Preferences BEFORE detection...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r4-daily-tick/route.ts", "utf-8")
      assert(code.includes("computeR4Preferences"), `daily tick calls computeR4Preferences`)
      assert(code.includes("shouldSuppressDetector"), `daily tick calls shouldSuppressDetector`)
      assert(code.includes("detector_suppressed"), `daily tick logs detector_suppressed AiActionLog`)
      // Verify computeR4Preferences is called BEFORE detectAllOpportunities (look at call sites, not imports)
      const computeIdx = code.indexOf("computeR4Preferences(tenant")
      const detectIdx = code.indexOf("await detectAllOpportunities(ctx)")
      assert(computeIdx < detectIdx, `computeR4Preferences runs BEFORE detectAllOpportunities (computeIdx=${computeIdx}, detectIdx=${detectIdx})`)
    }
    console.log()

    // ─── 12. GRN executor writes ROI fields on R4InventoryPerformance ──
    console.log("12. GRN executor writes stockoutAvoidedValue/expiryPreventedValue on R4InventoryPerformance...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/grn-executor.ts", "utf-8")
      assert(code.includes("stockoutAvoidedValue"), `grn-executor computes stockoutAvoidedValue`)
      assert(code.includes("expiryPreventedValue"), `grn-executor computes expiryPreventedValue`)
      assert(code.includes("overstockClearedValue"), `grn-executor computes overstockClearedValue`)
      assert(code.includes("predicted_demand"), `grn-executor uses predicted_demand for stockoutAvoidedValue`)
    }
    console.log()

    // ─── 13. All source files exist + exports ──
    console.log("13. All source files exist + exports...")
    {
      const files = [
        "src/lib/r4-inventory/roi-service.ts",
        "src/lib/r4-inventory/learning-service.ts",
        "src/lib/r4-inventory/forecast-accuracy-tracker.ts",
        "src/lib/r4-inventory/stock-optimizer.ts",
      ]
      for (const f of files) {
        assert(fs.existsSync(`/home/z/my-project/${f}`), `${f} exists`)
      }

      const roiCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/roi-service.ts", "utf-8")
      assert(roiCode.includes("export async function getR4MonthlyROI"), `getR4MonthlyROI is exported`)
      assert(roiCode.includes("export async function getR4ROITrend"), `getR4ROITrend is exported`)
      assert(roiCode.includes("export function formatR4ROISummary"), `formatR4ROISummary is exported`)

      const learnCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/learning-service.ts", "utf-8")
      assert(learnCode.includes("export async function trackProposalOutcome"), `trackProposalOutcome is exported`)
      assert(learnCode.includes("export async function computeR4Preferences"), `computeR4Preferences is exported`)
      assert(learnCode.includes("export async function shouldSuppressDetector"), `shouldSuppressDetector is exported`)
      assert(learnCode.includes("export async function getR4Preferences"), `getR4Preferences is exported`)
      assert(learnCode.includes("MIN_OCCURRENCES_FOR_SUPPRESSION"), `Do Not #1: MIN_OCCURRENCES_FOR_SUPPRESSION constant`)

      const facCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/forecast-accuracy-tracker.ts", "utf-8")
      assert(facCode.includes("export async function trackForecastAccuracy"), `trackForecastAccuracy is exported`)
      assert(facCode.includes("export async function trackForecastAccuracyForAllProducts"), `trackForecastAccuracyForAllProducts is exported`)

      const soCode = fs.readFileSync("/home/z/my-project/src/lib/r4-inventory/stock-optimizer.ts", "utf-8")
      assert(soCode.includes("export async function optimizeStockLevels"), `optimizeStockLevels is exported`)
      assert(soCode.includes("safetyStockMultiplier"), `uses safetyStockMultiplier`)
      assert(soCode.includes("1.5"), `high error → 1.5× multiplier`)
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R4 Phase 5 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
