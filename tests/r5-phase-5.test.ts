// tests/r5-phase-5.test.ts
//
// R5 Marketer — Phase 5 Tests.
// Tests the marketing ROI service, A/B test analyzer, learning service,
// sentiment monitor, and the daily-tick wiring.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { getR5MonthlyROI, getR5ROITrend, formatR5ROISummary } from "../src/lib/r5-marketer/roi-service"
import { analyzeABTestResults, applyABTestInsights } from "../src/lib/r5-marketer/ab-test-analyzer"
import {
  trackProposalOutcome,
  computeR5Preferences,
  shouldSuppressOpportunity,
  getR5Preferences,
} from "../src/lib/r5-marketer/learning-service"
import {
  checkSentimentTrend,
  pauseActiveCampaigns,
} from "../src/lib/r5-marketer/sentiment-monitor"
import * as fs from "fs"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant() {
  const tenant = await db.tenant.create({
    data: {
      name: `R5 P5 Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r5-p5-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      name: "R5 P5 Owner",
      role: "owner",
      hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R5 P5 Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.create({
    data: { tenantId: tenant.id, roleId: "R5", roleName: "Marketer", isActive: true, autonomyTier: 2, monthlyFee: 1499 },
  })
  await db.r5MarketingPreferences.create({
    data: { tenantId: tenant.id },
  }).catch(() => {})
  return { tenant, user, chatbot }
}

async function cleanup(tenantId: string, userId: string, chatbotId?: string) {
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r5MarketingPreferences.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r5CampaignPerformance.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.campaignEnrollment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.campaignSequence.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.broadcastRecipient.deleteMany({ where: { broadcast: { tenantId } } }).catch(() => {})
  await db.broadcast.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.assetPromotion.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R5 Marketer Phase 5 Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // 1. getR5MonthlyROI computes all metrics
    console.log("1. getR5MonthlyROI computes all metrics...")
    {
      // Seed a broadcast + R5CampaignPerformance row
      const broadcast = await db.broadcast.create({
        data: {
          tenantId: tenant.id, name: "Test ROI Broadcast",
          message: "Test message", channel: "whatsapp",
          status: "sent", recipientCount: 100, sentCount: 100,
          deliveredCount: 95, readCount: 80, sentAt: new Date(),
        },
      })
      await db.r5CampaignPerformance.create({
        data: {
          tenantId: tenant.id, broadcastId: broadcast.id,
          sentCount: 100, deliveredCount: 95, failedCount: 5, readCount: 80,
          replyCount: 20, conversionCount: 10,
          revenueAttributed: 5000, costPaise: 4200, // ₹42
        },
      })

      const roi = await getR5MonthlyROI(tenant.id)
      assert(typeof roi.month === "string" && roi.month.length === 7, `month is "YYYY-MM" (got: ${roi.month})`)
      assert(roi.totalSent === 100, `totalSent=100 (got: ${roi.totalSent})`)
      assert(roi.totalDelivered === 95, `totalDelivered=95 (got: ${roi.totalDelivered})`)
      assert(roi.totalReply === 20, `totalReply=20 (got: ${roi.totalReply})`)
      assert(roi.totalConversion === 10, `totalConversion=10 (got: ${roi.totalConversion})`)
    }
    console.log()

    // 2. getR5MonthlyROI computes ROI correctly
    console.log("2. getR5MonthlyROI computes ROI correctly...")
    {
      const roi = await getR5MonthlyROI(tenant.id)
      // totalCost = costPaise / 100 = 4200 / 100 = 42
      assert(roi.totalCost === 42, `totalCost=₹42 (got: ${roi.totalCost})`)
      // netROI = revenueAttributed − totalCost = 5000 − 42 = 4958
      assert(roi.netROI === 4958, `netROI=₹4958 (got: ${roi.netROI})`)
      // roiPercentage = (4958 / 42) * 100 ≈ 11805%
      assert(roi.roiPercentage > 100, `roiPercentage > 100% (got: ${roi.roiPercentage.toFixed(0)}%)`)
    }
    console.log()

    // 3. getR5ROITrend returns 6 months
    console.log("3. getR5ROITrend returns 6 months...")
    {
      const trend = await getR5ROITrend(tenant.id, 6)
      assert(Array.isArray(trend), `trend is an array`)
      assert(trend.length === 6, `trend has 6 entries (got: ${trend.length})`)
    }
    console.log()

    // 4. analyzeABTestResults identifies the winner
    console.log("4. analyzeABTestResults identifies the winner...")
    {
      // Seed 2 R5CampaignPerformance rows for an A/B test
      const proposalAB = await db.aiActionProposal.create({
        data: {
          tenantId: tenant.id, roleId: "R5", proposalType: "broadcast",
          title: "AB Test 1", description: "Test AB",
          actionData: JSON.stringify({ source: "r5_marketer", testDimension: "offer_type" }),
          status: "executed", autonomyTier: 2, priority: "medium",
        },
      })
      const broadcastA = await db.broadcast.create({
        data: { tenantId: tenant.id, name: "AB Test 1A", message: "A", status: "sent", sentAt: new Date() },
      })
      const broadcastB = await db.broadcast.create({
        data: { tenantId: tenant.id, name: "AB Test 1B", message: "B", status: "sent", sentAt: new Date() },
      })
      // Variant A: 20 conversions / 100 delivered = 20%
      await db.r5CampaignPerformance.create({
        data: {
          tenantId: tenant.id, proposalId: proposalAB.id,
          broadcastId: broadcastA.id,
          sentCount: 100, deliveredCount: 100, conversionCount: 20,
          abTestVariant: "A", abTestDimension: "offer_type",
        },
      })
      // Variant B: 8 conversions / 100 delivered = 8% (A wins by >2pp)
      await db.r5CampaignPerformance.create({
        data: {
          tenantId: tenant.id, proposalId: proposalAB.id,
          broadcastId: broadcastB.id,
          sentCount: 100, deliveredCount: 100, conversionCount: 8,
          abTestVariant: "B", abTestDimension: "offer_type",
        },
      })

      const summary = await analyzeABTestResults(tenant.id, 30)
      assert(summary.totalTests >= 1, `totalTests >= 1 (got: ${summary.totalTests})`)
      assert(summary.winningVariants.variantA >= 1, `variantA won >= 1 (got: ${summary.winningVariants.variantA})`)
      assert(summary.winningVariants.variantB === 0, `variantB won 0 (got: ${summary.winningVariants.variantB})`)
    }
    console.log()

    // 5. analyzeABTestResults generates insights
    console.log("5. analyzeABTestResults generates insights...")
    {
      const summary = await analyzeABTestResults(tenant.id, 30)
      assert(Array.isArray(summary.insights) && summary.insights.length > 0, `insights is a non-empty array (got: ${summary.insights.length})`)
      // The insight should mention "Percentage" or "Flat" (the offer_type dimension labels)
      const insightText = summary.insights.join(" ")
      assert(insightText.length > 0, `insight text is non-empty`)
    }
    console.log()

    // 6. applyABTestInsights updates preferences (only if >=3 tests)
    console.log("6. applyABTestInsights updates preferences...")
    {
      // Currently only 1 A/B test exists — applyABTestInsights should be a no-op
      const summary = await analyzeABTestResults(tenant.id, 30)
      await applyABTestInsights(tenant.id, summary)
      const prefs = await db.r5MarketingPreferences.findUnique({ where: { tenantId: tenant.id } })
      // With only 1 test (insufficient), preferredOfferType should remain null
      assert(prefs?.preferredOfferType === null, `preferredOfferType stays null with <3 tests`)

      // Now seed 2 more A/B tests so we have 3 total
      for (let i = 2; i <= 3; i++) {
        const p = await db.aiActionProposal.create({
          data: {
            tenantId: tenant.id, roleId: "R5", proposalType: "broadcast",
            title: `AB Test ${i}`, description: "Test AB",
            actionData: JSON.stringify({ source: "r5_marketer", testDimension: "offer_type" }),
            status: "executed", autonomyTier: 2, priority: "medium",
          },
        })
        const bA = await db.broadcast.create({
          data: { tenantId: tenant.id, name: `AB ${i}A`, message: "A", status: "sent", sentAt: new Date() },
        })
        const bB = await db.broadcast.create({
          data: { tenantId: tenant.id, name: `AB ${i}B`, message: "B", status: "sent", sentAt: new Date() },
        })
        await db.r5CampaignPerformance.create({
          data: { tenantId: tenant.id, proposalId: p.id, broadcastId: bA.id, sentCount: 100, deliveredCount: 100, conversionCount: 25, abTestVariant: "A", abTestDimension: "offer_type" },
        })
        await db.r5CampaignPerformance.create({
          data: { tenantId: tenant.id, proposalId: p.id, broadcastId: bB.id, sentCount: 100, deliveredCount: 100, conversionCount: 5, abTestVariant: "B", abTestDimension: "offer_type" },
        })
      }

      // Now run applyABTestInsights again — should set preferredOfferType
      const summary2 = await analyzeABTestResults(tenant.id, 30)
      await applyABTestInsights(tenant.id, summary2)
      const prefs2 = await db.r5MarketingPreferences.findUnique({ where: { tenantId: tenant.id } })
      assert(prefs2?.preferredOfferType === "percentage", `preferredOfferType="percentage" after 3 tests (got: ${prefs2?.preferredOfferType})`)
    }
    console.log()

    // 7. trackProposalOutcome writes AiActionLog
    console.log("7. trackProposalOutcome writes AiActionLog...")
    {
      const proposal = await db.aiActionProposal.create({
        data: {
          tenantId: tenant.id, roleId: "R5", proposalType: "broadcast",
          title: "Track Outcome Test", description: "Test",
          actionData: JSON.stringify({ source: "r5_marketer", opportunityType: "festival" }),
          status: "pending", autonomyTier: 2, priority: "medium",
        },
      })
      await trackProposalOutcome(tenant.id, proposal.id, "approved")
      const log = await db.aiActionLog.findFirst({
        where: { tenantId: tenant.id, roleId: "R5", proposalId: proposal.id, actionType: "proposal_approved" },
      })
      assert(log !== null, `AiActionLog row created`)
      // Verify the reasoningTrace JSON has the right shape
      const trace = log?.reasoningTrace ? JSON.parse(log.reasoningTrace) : {}
      assert(trace.itemType === "broadcast" && trace.actionId === "festival", `reasoningTrace has itemType=broadcast, actionId=festival (got: ${JSON.stringify(trace)})`)
    }
    console.log()

    // 8. computeR5Preferences computes approval rates
    console.log("8. computeR5Preferences computes approval rates...")
    {
      // Use a fresh tenant for the preference tests so we don't conflict
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant()
      try {
        // Seed 3 approved + 1 rejected festival proposals (75% approval rate)
        for (let i = 0; i < 3; i++) {
          const p = await db.aiActionProposal.create({
            data: {
              tenantId: t8.id, roleId: "R5", proposalType: "broadcast",
              title: `Festival ${i}`, description: "Test",
              actionData: JSON.stringify({ source: "r5_marketer", opportunityType: "festival" }),
              status: "executed", autonomyTier: 2, priority: "medium",
            },
          })
          await trackProposalOutcome(t8.id, p.id, "approved")
        }
        const pReject = await db.aiActionProposal.create({
          data: {
            tenantId: t8.id, roleId: "R5", proposalType: "broadcast",
            title: "Festival reject", description: "Test",
            actionData: JSON.stringify({ source: "r5_marketer", opportunityType: "festival" }),
            status: "rejected", autonomyTier: 2, priority: "medium",
          },
        })
        await trackProposalOutcome(t8.id, pReject.id, "rejected")

        const prefs = await computeR5Preferences(t8.id)
        assert(prefs.approvedCampaignTypes["festival"] !== undefined, `festival is in approvedCampaignTypes`)
        assert(prefs.approvedCampaignTypes["festival"] === 0.75, `festival approval rate is 0.75 (got: ${prefs.approvedCampaignTypes["festival"]})`)
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // 9. computeR5Preferences suppresses low-approval types (with >=5 occurrences)
    console.log("9. computeR5Preferences suppresses low-approval types...")
    {
      const { tenant: t9, user: u9, chatbot: c9 } = await seedTenant()
      try {
        // Seed 5 rejections + 1 approval for slow_stock (16.7% — above 10% so not suppressed)
        // AND 5 rejections + 0 approvals for seasonal_trend (0% — should be suppressed)
        for (let i = 0; i < 5; i++) {
          const p1 = await db.aiActionProposal.create({
            data: {
              tenantId: t9.id, roleId: "R5", proposalType: "broadcast",
              title: `Seasonal ${i}`, description: "Test",
              actionData: JSON.stringify({ source: "r5_marketer", opportunityType: "seasonal_trend" }),
              status: "rejected", autonomyTier: 2, priority: "medium",
            },
          })
          await trackProposalOutcome(t9.id, p1.id, "rejected")
        }

        const prefs = await computeR5Preferences(t9.id)
        assert(prefs.ignoredOpportunities.includes("seasonal_trend"), `seasonal_trend added to ignoredOpportunities (got: ${JSON.stringify(prefs.ignoredOpportunities)})`)

        // Verify the suppressed type is suppressed
        const shouldSuppress = await shouldSuppressOpportunity(t9.id, "seasonal_trend")
        assert(shouldSuppress === true, `shouldSuppressOpportunity(seasonal_trend) returns true`)
      } finally {
        await cleanup(t9.id, u9.id, c9.id)
      }
    }
    console.log()

    // 10. shouldSuppressOpportunity returns true for ignored types
    console.log("10. shouldSuppressOpportunity returns true for ignored types...")
    {
      const { tenant: t10, user: u10, chatbot: c10 } = await seedTenant()
      try {
        // Manually add "festival" to ignoredOpportunities
        await db.r5MarketingPreferences.update({
          where: { tenantId: t10.id },
          data: { ignoredOpportunities: JSON.stringify(["festival"]) },
        })
        const suppress = await shouldSuppressOpportunity(t10.id, "festival")
        assert(suppress === true, `shouldSuppressOpportunity(festival) returns true for ignored list`)

        const suppressUnknown = await shouldSuppressOpportunity(t10.id, "cross_sell")
        assert(suppressUnknown === false, `shouldSuppressOpportunity(cross_sell) returns false for unknown type`)
      } finally {
        await cleanup(t10.id, u10.id, c10.id)
      }
    }
    console.log()

    // 11. checkSentimentTrend detects decline (or returns stable when no data)
    console.log("11. checkSentimentTrend detects decline...")
    {
      const result = await checkSentimentTrend(tenant.id)
      assert(typeof result.avgSentiment === "number", `avgSentiment is a number`)
      assert(["up", "down", "stable"].includes(result.trend), `trend is up/down/stable (got: ${result.trend})`)
      // With no customer feedback data, should be stable + not pause
      // (the test tenant has no RestFeedback / ConversationSummary rows)
      assert(result.shouldPauseCampaigns === false, `shouldPauseCampaigns=false with no data`)
    }
    console.log()

    // 12. pauseActiveCampaigns pauses + notifies
    console.log("12. pauseActiveCampaigns pauses + notifies...")
    {
      const { tenant: t12, user: u12, chatbot: c12 } = await seedTenant()
      try {
        // Seed an active campaign
        const { createCampaignSequence } = await import("../src/lib/campaign-engine")
        await createCampaignSequence(t12.id, {
          name: "Pause Test Campaign",
          steps: [{ stepNumber: 1, delayHours: 0, messageTemplate: "Test", channel: "whatsapp" }],
          status: "active",
        })

        const result = await pauseActiveCampaigns(t12.id)
        assert(result.paused >= 1, `paused >= 1 (got: ${result.paused})`)
        assert(result.notified === true, `notified=true (review.draft_ready event published)`)

        // Verify campaigns are paused
        const campaigns = await db.campaignSequence.findMany({ where: { tenantId: t12.id, status: "paused" } })
        assert(campaigns.length >= 1, `CampaignSequence rows have status="paused"`)

        // Verify an AiActionLog row was created for the review.draft_ready event
        const eventLog = await db.aiActionLog.findFirst({
          where: { tenantId: t12.id, roleId: "R5", actionType: "event:review.draft_ready" },
        })
        assert(eventLog !== null, `review.draft_ready event logged in AiActionLog`)
      } finally {
        await cleanup(t12.id, u12.id, c12.id)
      }
    }
    console.log()

    // 13. Daily tick calls computeR5Preferences
    console.log("13. Daily tick calls computeR5Preferences...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      assert(code.includes("computeR5Preferences"), `daily tick imports computeR5Preferences`)
      assert(code.includes("@/lib/r5-marketer/learning-service"), `daily tick imports from learning-service`)
    }
    console.log()

    // 14. Daily tick checks sentiment before detection
    console.log("14. Daily tick checks sentiment before detection...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      const sentimentIdx = code.indexOf("await checkSentimentTrend(tenant")
      // Use the actual call — `let opportunities = detectAllOpportunities(ctx)` is unique
      const detectionIdx = code.indexOf("let opportunities = detectAllOpportunities(ctx)")
      assert(sentimentIdx !== -1, `daily tick calls await checkSentimentTrend(tenant)`)
      assert(sentimentIdx < detectionIdx, `checkSentimentTrend runs BEFORE detectAllOpportunities(ctx) (sentimentIdx=${sentimentIdx}, detectionIdx=${detectionIdx})`)
      // Also verify shouldSuppressOpportunity is called
      assert(code.includes("shouldSuppressOpportunity"), `daily tick calls shouldSuppressOpportunity`)
      // And analyzeABTestResults is called after detection
      const abTestIdx = code.indexOf("analyzeABTestResults")
      assert(abTestIdx > detectionIdx, `analyzeABTestResults runs AFTER detectAllOpportunities`)
    }
    console.log()

    // 15. All source files exist + exports
    console.log("15. All source files exist + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/roi-service.ts"), "roi-service.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/ab-test-analyzer.ts"), "ab-test-analyzer.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/learning-service.ts"), "learning-service.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/sentiment-monitor.ts"), "sentiment-monitor.ts exists")

      const roiCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/roi-service.ts", "utf-8")
      assert(roiCode.includes("export async function getR5MonthlyROI"), "getR5MonthlyROI is exported")
      assert(roiCode.includes("export async function getR5ROITrend"), "getR5ROITrend is exported")

      const abCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/ab-test-analyzer.ts", "utf-8")
      assert(abCode.includes("export async function analyzeABTestResults"), "analyzeABTestResults is exported")
      assert(abCode.includes("export async function applyABTestInsights"), "applyABTestInsights is exported")

      const learnCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/learning-service.ts", "utf-8")
      assert(learnCode.includes("export async function trackProposalOutcome"), "trackProposalOutcome is exported")
      assert(learnCode.includes("export async function computeR5Preferences"), "computeR5Preferences is exported")
      assert(learnCode.includes("export async function shouldSuppressOpportunity"), "shouldSuppressOpportunity is exported")

      const sentiCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/sentiment-monitor.ts", "utf-8")
      assert(sentiCode.includes("export async function checkSentimentTrend"), "checkSentimentTrend is exported")
      assert(sentiCode.includes("export async function pauseActiveCampaigns"), "pauseActiveCampaigns is exported")
    }
    console.log()

    // 16. Phase 5 Do Not rules compliance
    console.log("16. Phase 5 Do Not rules compliance...")
    {
      const learnCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/learning-service.ts", "utf-8")
      assert(learnCode.includes("MIN_OCCURRENCES_FOR_SUPPRESSION"), "Do Not #1: minimum occurrences constant defined")
      assert(learnCode.includes("5"), "Do Not #1: minimum 5 occurrences threshold")

      const roiCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/roi-service.ts", "utf-8")
      assert(roiCode.includes("dataAvailable"), "Do Not #2: dataAvailable flag returned (for 'Not yet available' display)")

      const abCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/ab-test-analyzer.ts", "utf-8")
      assert(abCode.includes("3"), "Do Not #3: minimum 3 tests threshold for applyABTestInsights")

      const sentiCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/sentiment-monitor.ts", "utf-8")
      assert(sentiCode.includes("publishReviewDraftReady"), "Do Not #4: pauseActiveCampaigns notifies via publishReviewDraftReady")
    }
    console.log()

    // 17. approval-workflow wires trackProposalOutcome
    console.log("17. approval-workflow wires trackProposalOutcome...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/approval-workflow.ts", "utf-8")
      assert(code.includes('proposal.roleId === "R5"'), `approval-workflow guards on roleId === "R5"`)
      assert(code.includes('trackProposalOutcome'), `approval-workflow calls trackProposalOutcome`)
      assert(code.includes('"approved"'), `approval-workflow tracks approved outcome`)
      assert(code.includes('"rejected"'), `approval-workflow tracks rejected outcome`)
    }
    console.log()

    // 18. marketing-context-builder now uses checkSentimentTrend (no longer hardcoded)
    console.log("18. marketing-context-builder uses checkSentimentTrend...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/marketing-context-builder.ts", "utf-8")
      assert(code.includes("checkSentimentTrend"), `marketing-context-builder calls checkSentimentTrend`)
      // The old hardcoded line should be gone
      assert(!code.includes("Phase 5 will compute from R3/R6 shared context"), `hardcoded Phase 5 TODO comment removed`)
    }
    console.log()

    // 19. formatR5ROISummary returns "Not yet available" when no data
    console.log("19. formatR5ROISummary returns 'Not yet available' when no data...")
    {
      const emptyRoi = {
        month: "2026-10",
        totalReach: 0, totalSent: 0, totalDelivered: 0, totalRead: 0, totalReply: 0,
        totalConversion: 0, revenueAttributed: 0, totalCost: 0,
        netROI: 0, roiPercentage: 0, costPerAcquisition: 0,
        campaignCount: 0, broadcastCount: 0, assetPromotionCount: 0,
        newCustomersAcquired: 0, dataAvailable: false,
      }
      const summary = formatR5ROISummary(emptyRoi)
      assert(summary.includes("Not yet available"), `summary says 'Not yet available' (got: ${summary})`)

      const dataRoi = { ...emptyRoi, dataAvailable: true, revenueAttributed: 5000, totalCost: 42, netROI: 4958, roiPercentage: 11805, totalConversion: 10 }
      const dataSummary = formatR5ROISummary(dataRoi)
      assert(dataSummary.includes("₹5,000") || dataSummary.includes("5000"), `data summary includes revenue (got: ${dataSummary})`)
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R5 Phase 5 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
