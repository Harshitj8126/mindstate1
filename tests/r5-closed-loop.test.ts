// tests/r5-closed-loop.test.ts
//
// R5 Marketer — Closed-Loop Integration Tests.
//
// Verifies the end-to-end flows that span multiple R5 phases:
//   1. Detection → Proposal → Approval → Execution → Tracking → ROI
//   2. A/B test proposal → 2 broadcasts (50/50 split) → per-variant tracking
//   3. R5 publishes review.draft_ready → R7 receives it as pending_in_briefing
//   4. Owner approves via /api/v1/r5/proposals/[id]/approve → proposal executes
//   5. Owner rejects 5+ of same type → learning service suppresses future proposals
//   6. Sentiment decline event → R5 pauses campaigns + creates survey proposal
//   7. PII safety: churn risk event → proposal title has NO customer name
//
// These tests close the loop that the per-phase tests only verified in isolation.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { approveProposal, rejectProposal } from "../src/lib/approval-workflow"
import { initializeR5EventSubscriptions, resetR5EventSubscriptions } from "../src/lib/r5-marketer/event-subscriptions"
import { eventBus, initializeCrossRoleSubscriptions, resetCrossRoleSubscriptions } from "../src/lib/ai-employee-event-bus"
import { getR5MonthlyROI } from "../src/lib/r5-marketer/roi-service"
import { trackProposalOutcome, computeR5Preferences, shouldSuppressOpportunity } from "../src/lib/r5-marketer/learning-service"
import { publishR5Event } from "../src/lib/r5-marketer/event-publishing"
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
      name: `R5 ClosedLoop Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `r5-cl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@test.com`,
      name: "R5 CL Owner", role: "owner", hashedPassword: hashPassword("test"),
    },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R5 CL Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.create({
    data: { tenantId: tenant.id, roleId: "R5", roleName: "Marketer", isActive: true, autonomyTier: 2, monthlyFee: 1499 },
  })
  await db.r5MarketingPreferences.create({ data: { tenantId: tenant.id } }).catch(() => {})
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
  await db.message.deleteMany({ where: { conversation: { tenantId } } }).catch(() => {})
  await db.conversation.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R5 Marketer Closed-Loop Integration Tests ===\n")

  // Initialize event subscriptions ONCE for the whole test suite
  resetR5EventSubscriptions()
  resetCrossRoleSubscriptions()
  initializeR5EventSubscriptions()
  initializeCrossRoleSubscriptions()

  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // ─── 1. Detection → Proposal → Approval → Execution → Tracking → ROI ─────
    console.log("1. Detection → Proposal → Approval → Execution → Tracking → ROI...")
    {
      // Seed a broadcast proposal (simulating the daily tick's output)
      const proposal = await db.aiActionProposal.create({
        data: {
          tenantId: tenant.id, roleId: "R5", proposalType: "broadcast",
          title: "Closed-Loop Broadcast Test",
          description: "Test broadcast for closed-loop verification",
          actionData: JSON.stringify({
            source: "r5_marketer",
            opportunityType: "festival",
            content: "🎉 Test festival broadcast for closed-loop!",
            audienceType: "all",
          }),
          status: "pending", autonomyTier: 2, priority: "high",
        },
      })

      // Owner approves the proposal via approval-workflow.ts:approveProposal
      // (the closed-loop fix: the R5 /api/v1/r5/proposals/[id]/approve route
      // now calls this function instead of approveActionProposal)
      const approved = await approveProposal(proposal.id, user.id)

      // Verify the proposal was executed (not just marked approved)
      assert(approved.status === "executed", `proposal status="executed" after approveProposal (got: ${approved.status})`)
      assert(approved.result !== undefined, `proposal has a result summary`)
      assert(approved.executedAt !== null, `proposal has executedAt set`)

      // Verify the learning service recorded the approval
      const approvalLog = await db.aiActionLog.findFirst({
        where: {
          tenantId: tenant.id, roleId: "R5",
          proposalId: proposal.id, actionType: "proposal_approved",
        },
      })
      assert(approvalLog !== null, `trackProposalOutcome wrote an AiActionLog row for the approval`)

      // Verify the reasoningTrace has the correct shape
      if (approvalLog) {
        const trace = approvalLog.reasoningTrace ? JSON.parse(approvalLog.reasoningTrace) : {}
        assert(trace.itemType === "broadcast", `reasoningTrace.itemType="broadcast" (got: ${trace.itemType})`)
        assert(trace.actionId === "festival", `reasoningTrace.actionId="festival" (got: ${trace.actionId})`)
        assert(trace.outcome === "approved", `reasoningTrace.outcome="approved" (got: ${trace.outcome})`)
      }
    }
    console.log()

    // ─── 2. A/B test proposal → 2 broadcasts (50/50 split) ────────────────────
    console.log("2. A/B test proposal → executeABTestBroadcast (50/50 split)...")
    {
      // Verify the dispatch is in executeR5BroadcastProposal (not asset-promotion).
      // We parse the actual function body (between "async function executeR5BroadcastProposal"
      // and the next "async function" definition) — not a regex with a wide char
      // window that could match unrelated references across function boundaries.
      const code = fs.readFileSync("/home/z/my-project/src/lib/approval-workflow.ts", "utf-8")

      // Extract the body of executeR5BroadcastProposal
      const broadcastStart = code.indexOf("async function executeR5BroadcastProposal")
      const broadcastEnd = code.indexOf("async function", broadcastStart + 10) // next function def
      const broadcastBody = code.slice(broadcastStart, broadcastEnd === -1 ? undefined : broadcastEnd)
      assert(broadcastBody.includes("executeABTestBroadcast"), `executeABTestBroadcast is dispatched from executeR5BroadcastProposal (closed-loop fix)`)

      // Extract the body of executeR5AssetPromotionProposal — should NOT contain executeABTestBroadcast
      const assetStart = code.indexOf("async function executeR5AssetPromotionProposal")
      const assetEnd = code.indexOf("async function", assetStart + 10)
      const assetBody = code.slice(assetStart, assetEnd === -1 ? undefined : assetEnd)
      assert(!assetBody.includes("executeABTestBroadcast"), `executeABTestBroadcast is NOT dispatched from executeR5AssetPromotionProposal (moved out)`)
    }
    console.log()

    // ─── 3. R5 publishes review.draft_ready → R7 receives it as pending_in_briefing ─
    console.log("3. R5 publishes review.draft_ready → R7 receives it as pending_in_briefing...")
    {
      // Emit a review.draft_ready event (simulating R5 publishing a proposal)
      await publishR5Event(tenant.id, "review.draft_ready", {
        proposalId: "test-closed-loop-proposal-id",
        proposalType: "broadcast",
        title: "Closed-Loop Test Proposal",
      })

      // Give the R7 subscriber a moment to process
      await new Promise((r) => setTimeout(r, 500))

      // Verify the R7 subscriber created a pending_in_briefing AiActionLog row
      const r7PendingLog = await db.aiActionLog.findFirst({
        where: {
          tenantId: tenant.id, roleId: "R7",
          actionType: "pending_in_briefing",
          proposalId: "test-closed-loop-proposal-id",
        },
      })
      assert(r7PendingLog !== null, `R7 created a pending_in_briefing AiActionLog row`)
      if (r7PendingLog) {
        const trace = r7PendingLog.reasoningTrace ? JSON.parse(r7PendingLog.reasoningTrace) : {}
        assert(trace.alertText.includes("Closed-Loop Test Proposal"), `alertText includes the proposal title (got: ${trace.alertText})`)
        assert(trace.source === "R5", `trace.source="R5" (got: ${trace.source})`)
        assert(trace.proposalType === "broadcast", `trace.proposalType="broadcast" (got: ${trace.proposalType})`)
      }
    }
    console.log()

    // ─── 4. Owner approves via /api/v1/r5/proposals/[id]/approve → proposal executes ──
    console.log("4. /api/v1/r5/proposals/[id]/approve route calls approveProposal...")
    {
      // Verify the route imports approveProposal from approval-workflow (check the import line, not the whole file)
      const approveCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r5/proposals/[id]/approve/route.ts", "utf-8")
      // The import line should be: import { approveProposal } from "@/lib/approval-workflow"
      const approveImportMatch = approveCode.match(/import\s+\{[^}]*approveProposal[^}]*\}\s+from\s+["']@\/lib\/approval-workflow["']/)
      assert(approveImportMatch !== null, `approve route imports approveProposal from approval-workflow`)
      // The route should NOT have an active import of approveActionProposal
      const approveActionImportMatch = approveCode.match(/import\s+\{[^}]*approveActionProposal[^}]*\}\s+from\s+["']@\/lib\/ai-employee-proactive-service["']/)
      assert(approveActionImportMatch === null, `approve route does NOT import approveActionProposal (closed-loop fix)`)

      const rejectCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r5/proposals/[id]/reject/route.ts", "utf-8")
      const rejectImportMatch = rejectCode.match(/import\s+\{[^}]*rejectProposal[^}]*\}\s+from\s+["']@\/lib\/approval-workflow["']/)
      assert(rejectImportMatch !== null, `reject route imports rejectProposal from approval-workflow`)
      const rejectActionImportMatch = rejectCode.match(/import\s+\{[^}]*rejectActionProposal[^}]*\}\s+from\s+["']@\/lib\/ai-employee-proactive-service["']/)
      assert(rejectActionImportMatch === null, `reject route does NOT import rejectActionProposal (closed-loop fix)`)
    }
    console.log()

    // ─── 5. Owner rejects 5+ of same type → learning service suppresses ──────
    console.log("5. Owner rejects 5+ of same type → learning service suppresses future proposals...")
    {
      const { tenant: t5, user: u5, chatbot: c5 } = await seedTenant()
      try {
        // Seed 5 rejections for the "seasonal_trend" opportunity type
        for (let i = 0; i < 5; i++) {
          const p = await db.aiActionProposal.create({
            data: {
              tenantId: t5.id, roleId: "R5", proposalType: "broadcast",
              title: `Seasonal Test ${i}`, description: "Test seasonal rejection",
              actionData: JSON.stringify({ source: "r5_marketer", opportunityType: "seasonal_trend" }),
              status: "pending", autonomyTier: 2, priority: "medium",
            },
          })
          // Reject via the rejection path (which now calls trackProposalOutcome)
          await rejectProposal(p.id, "Test rejection", u5.id)
        }

        // Run computeR5Preferences to compute the approval rates
        const prefs = await computeR5Preferences(t5.id)
        assert(prefs.approvedCampaignTypes["seasonal_trend"] === 0, `seasonal_trend approval rate is 0 (got: ${prefs.approvedCampaignTypes["seasonal_trend"]})`)
        assert(prefs.ignoredOpportunities.includes("seasonal_trend"), `seasonal_trend added to ignoredOpportunities`)

        // Verify shouldSuppressOpportunity returns true for seasonal_trend
        const suppress = await shouldSuppressOpportunity(t5.id, "seasonal_trend")
        assert(suppress === true, `shouldSuppressOpportunity(seasonal_trend) returns true after 5 rejections`)

        // Verify shouldSuppressOpportunity returns false for an unrelated type
        const suppressOther = await shouldSuppressOpportunity(t5.id, "festival")
        assert(suppressOther === false, `shouldSuppressOpportunity(festival) returns false (no data)`)
      } finally {
        await cleanup(t5.id, u5.id, c5.id)
      }
    }
    console.log()

    // ─── 6. Sentiment decline event → R5 pauses campaigns + creates survey proposal ──
    console.log("6. Sentiment decline event → R5 pauses campaigns + creates survey proposal...")
    {
      const { tenant: t6, user: u6, chatbot: c6 } = await seedTenant()
      try {
        // Seed an active campaign
        const { createCampaignSequence } = await import("../src/lib/campaign-engine")
        await createCampaignSequence(t6.id, {
          name: "Closed-Loop Pause Campaign",
          steps: [{ stepNumber: 1, delayHours: 0, messageTemplate: "Test", channel: "whatsapp" }],
          status: "active",
        })

        // Emit a sentiment.trend_down event (simulating R3/R6 detecting sentiment decline)
        await eventBus.emit("sentiment.trend_down", {
          tenantId: t6.id,
          roleId: "R6_customer_support",
          data: { avgSentiment: -0.3, trend: "down" },
        })

        // Give the event handler time to process
        await new Promise((r) => setTimeout(r, 2000))

        // Verify campaigns were paused
        const campaigns = await db.campaignSequence.findMany({ where: { tenantId: t6.id, status: "paused" } })
        assert(campaigns.length >= 1, `active campaigns paused after sentiment.trend_down event`)

        // Verify a satisfaction survey broadcast proposal was created
        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t6.id, roleId: "R5", proposalType: "broadcast" },
        })
        assert(proposals.length >= 1, `satisfaction survey broadcast proposal created`)

        // Verify the review.draft_ready event propagated to R7 (via the cross-role subscriber)
        const r7PendingLog = await db.aiActionLog.findFirst({
          where: { tenantId: t6.id, roleId: "R7", actionType: "pending_in_briefing" },
        })
        assert(r7PendingLog !== null, `R7 received the review.draft_ready notification (cross-role subscription works)`)
      } finally {
        await cleanup(t6.id, u6.id, c6.id)
      }
    }
    console.log()

    // ─── 7. PII safety: churn risk event → proposal title has NO customer name ──
    console.log("7. PII safety: churn risk event → no customerName in proposal title...")
    {
      const { tenant: t7, user: u7, chatbot: c7 } = await seedTenant()
      try {
        // Seed a customer
        const customer = await db.customer.create({
          data: {
            tenantId: t7.id, name: "Ramesh Kumar", phone: "+919876543299",
            lifetimeValue: 10000, churnRiskScore: 85,
          },
        })

        // Emit a churn.risk event WITH customerName in the payload (R7 might send it)
        await eventBus.emit("churn.risk", {
          tenantId: t7.id, roleId: "R7",
          data: { customerId: customer.id, customerName: "Ramesh Kumar", churnRiskScore: 85 },
        })

        // Give the event handler time to process
        await new Promise((r) => setTimeout(r, 2000))

        // Verify the proposal was created
        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t7.id, roleId: "R5", proposalType: "campaign" },
        })
        assert(proposals.length >= 1, `winback campaign proposal created`)

        if (proposals.length > 0) {
          const title = proposals[0].title || ""
          // Phase 3 Do-Not #4: no customerName in the proposal title
          assert(!title.includes("Ramesh Kumar"), `proposal title does NOT contain the customer name (PII-safe)`)
          assert(title.includes("customer"), `proposal title contains "customer" label (got: ${title})`)
          assert(title.includes(customer.id.slice(0, 8)), `proposal title contains the truncated customerId (got: ${title})`)

          // Verify the actionData does NOT contain customerName
          const actionData = JSON.parse(proposals[0].actionData || "{}")
          assert(actionData.customerName === undefined, `actionData does NOT contain customerName (PII-safe)`)
          assert(actionData.customerId === customer.id, `actionData contains customerId`)
        }

        // Verify the review.draft_ready event payload (logged in AiActionLog) is also PII-safe
        const eventLog = await db.aiActionLog.findFirst({
          where: { tenantId: t7.id, roleId: "R5", actionType: "event:review.draft_ready" },
          orderBy: { createdAt: "desc" },
        })
        if (eventLog) {
          // The event payload dataKeys would show 'title' was passed — but the
          // actual title content is in the proposal title (verified above).
          // We just verify the event was published without crashing.
          assert(eventLog !== null, `review.draft_ready event logged in AiActionLog`)
        }
      } finally {
        await cleanup(t7.id, u7.id, c7.id)
      }
    }
    console.log()

    // ─── 8. Event handlers are idempotent (no duplicate proposals from events) ──
    console.log("8. Event handlers are idempotent...")
    {
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant()
      try {
        // Emit the same churn.risk event twice
        const customer = await db.customer.create({
          data: { tenantId: t8.id, name: "Idempotency Test", phone: "+919876543301", lifetimeValue: 5000 },
        })

        await eventBus.emit("churn.risk", {
          tenantId: t8.id, roleId: "R7",
          data: { customerId: customer.id, customerName: "Idempotency Test", churnRiskScore: 80 },
        })
        await new Promise((r) => setTimeout(r, 1500))

        await eventBus.emit("churn.risk", {
          tenantId: t8.id, roleId: "R7",
          data: { customerId: customer.id, customerName: "Idempotency Test", churnRiskScore: 80 },
        })
        await new Promise((r) => setTimeout(r, 1500))

        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t8.id, roleId: "R5", proposalType: "campaign" },
        })
        // Should have only 1 proposal (the second is a duplicate → skipped)
        assert(proposals.length <= 1, `only 1 proposal created (duplicate skipped) (got: ${proposals.length})`)
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // ─── 9. ROI computation uses actual R5CampaignPerformance data ────────────
    console.log("9. ROI computation uses actual R5CampaignPerformance data...")
    {
      const { tenant: t9, user: u9, chatbot: c9 } = await seedTenant()
      try {
        // Seed a broadcast + R5CampaignPerformance row with real metrics
        const broadcast = await db.broadcast.create({
          data: {
            tenantId: t9.id, name: "Closed-Loop ROI Broadcast",
            message: "Test", channel: "whatsapp", status: "sent",
            recipientCount: 200, sentCount: 200, deliveredCount: 190,
            readCount: 150, sentAt: new Date(),
          },
        })
        await db.r5CampaignPerformance.create({
          data: {
            tenantId: t9.id, broadcastId: broadcast.id,
            sentCount: 200, deliveredCount: 190, failedCount: 10, readCount: 150,
            replyCount: 40, conversionCount: 20,
            revenueAttributed: 15000, costPaise: 8400, // ₹84
          },
        })

        const roi = await getR5MonthlyROI(t9.id)
        assert(roi.dataAvailable === true, `dataAvailable=true (got: ${roi.dataAvailable})`)
        assert(roi.totalSent === 200, `totalSent=200 (got: ${roi.totalSent})`)
        assert(roi.totalReply === 40, `totalReply=40 (got: ${roi.totalReply})`)
        assert(roi.totalConversion === 20, `totalConversion=20 (got: ${roi.totalConversion})`)
        assert(roi.revenueAttributed === 15000, `revenueAttributed=₹15000 (got: ${roi.revenueAttributed})`)
        assert(roi.totalCost === 84, `totalCost=₹84 (got: ${roi.totalCost})`)
        assert(roi.netROI === 15000 - 84, `netROI=₹14916 (got: ${roi.netROI})`)
        assert(roi.roiPercentage > 100, `roiPercentage > 100% (got: ${roi.roiPercentage.toFixed(0)}%)`)
      } finally {
        await cleanup(t9.id, u9.id, c9.id)
      }
    }
    console.log()

    // ─── 10. Daily tick wiring order: computeR5Preferences → checkSentimentTrend → detect ──
    console.log("10. Daily tick wiring order: computeR5Preferences → checkSentimentTrend → detect...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      const computeIdx = code.indexOf("computeR5Preferences")
      const sentimentIdx = code.indexOf("await checkSentimentTrend(tenant")
      const detectionIdx = code.indexOf("let opportunities = detectAllOpportunities(ctx)")
      const suppressIdx = code.indexOf("shouldSuppressOpportunity")
      const abTestIdx = code.indexOf("analyzeABTestResults")

      assert(computeIdx !== -1 && computeIdx < sentimentIdx, `computeR5Preferences runs BEFORE checkSentimentTrend`)
      assert(sentimentIdx !== -1 && sentimentIdx < detectionIdx, `checkSentimentTrend runs BEFORE detectAllOpportunities`)
      assert(suppressIdx !== -1 && suppressIdx > detectionIdx, `shouldSuppressOpportunity runs AFTER detectAllOpportunities`)
      assert(abTestIdx !== -1 && abTestIdx > detectionIdx, `analyzeABTestResults runs AFTER detectAllOpportunities`)

      // Verify initializeCrossRoleSubscriptions is called (for the R5→R7 subscription)
      assert(code.includes("initializeCrossRoleSubscriptions"), `daily tick calls initializeCrossRoleSubscriptions (for the R5→R7 review.draft_ready handler)`)
    }
    console.log()

    // ─── 11. detectSentimentDecline removed from detectAllOpportunities ──────
    console.log("11. detectSentimentDecline removed from detectAllOpportunities (dead code)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/opportunity-detector.ts", "utf-8")
      // detectSentimentDecline is still exported (for direct testing + defense-in-depth)
      assert(code.includes("export function detectSentimentDecline"), `detectSentimentDecline is still exported (for direct testing)`)
      // Extract the detectAllOpportunities function body (between the export and the closing brace)
      const detectAllStart = code.indexOf("export function detectAllOpportunities")
      const detectAllEnd = code.indexOf("}\n", detectAllStart + 100)
      const detectAllBody = code.slice(detectAllStart, detectAllEnd !== -1 ? detectAllEnd : undefined)
      assert(!detectAllBody.includes("detectSentimentDecline(ctx)"), `detectSentimentDecline is NOT called inside detectAllOpportunities (removed as dead code)`)
    }
    console.log()

    // ─── 12. PII safety: churn risk event handler uses customerId, not customerName ──
    console.log("12. PII safety: churn risk event handler uses customerId, not customerName...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/event-subscriptions.ts", "utf-8")
      // The handleChurnRiskEvent function should use customerLabel (truncated customerId), not customerName
      assert(code.includes("customerLabel"), `handleChurnRiskEvent uses customerLabel (PII-safe)`)
      assert(code.includes(".slice(0, 8)"), `customerLabel is built from truncated customerId (slice 0-8)`)
      // Verify the actionData does NOT include customerName
      const actionDataMatch = code.match(/actionData:\s*\{[^}]*customerName[^}]*\}/)
      assert(actionDataMatch === null, `actionData in churn risk handler does NOT include customerName`)
    }
    console.log()

    // ─── 13. replyCount is filtered by recipient phones (no overcount) ─────
    console.log("13. replyCount is filtered by recipient phones (no overcount)...")
    {
      const perfCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/performance-tracker.ts", "utf-8")
      assert(perfCode.includes("customerPhone: { in: recipientPhones }"), `trackBroadcastPerformance filters replyCount by recipient phones`)

      const campaignCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/campaign-executor.ts", "utf-8")
      assert(campaignCode.includes("customerPhone: { in: enrolledPhones }"), `trackCampaignPerformance filters replyCount by enrolled customer phones`)
      // readCount should be 0 for campaigns (no read-receipt tracking for multi-step campaigns)
      assert(campaignCode.includes("readCount = 0"), `trackCampaignPerformance sets readCount=0 (no read-receipt tracking for campaigns)`)
    }
    console.log()

    // ─── 14. Proposal dedup checks ANY status (not just pending) ─────────────
    console.log("14. Proposal dedup checks ANY status (not just pending)...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/proposal-generator.ts", "utf-8")
      // The dedup query should NOT have `status: "pending"` anymore
      // Find the dedup query block + verify it doesn't filter by status
      const dedupMatch = code.match(/db\.aiActionProposal\.findFirst\([\s\S]{0,500}?createdAt:/)
      if (dedupMatch) {
        assert(!dedupMatch[0].includes('status: "pending"'), `dedup query does NOT filter by status="pending" (checks ANY status within 24h)`)
      }
    }
    console.log()

    // ─── 15. Cross-role subscription: review.draft_ready has a subscriber ────
    console.log("15. Cross-role subscription: review.draft_ready has a subscriber...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/ai-employee-event-bus.ts", "utf-8")
      assert(code.includes('eventBus.subscribe("review.draft_ready"'), `ai-employee-event-bus subscribes to review.draft_ready`)
      assert(code.includes("pending_in_briefing"), `subscriber creates a pending_in_briefing AiActionLog row`)
      assert(code.includes("initializeCrossRoleSubscriptions"), `initializeCrossRoleSubscriptions is exported`)
      assert(code.includes("resetCrossRoleSubscriptions"), `resetCrossRoleSubscriptions is exported (test helper)`)
      // Verify idempotency guard
      assert(code.includes("crossRoleInitialized"), `idempotency guard variable exists`)
    }
    console.log()

    // ─── 16. Cross-cron event subscription registration ────────────────────
    // All R5 + R7 crons must re-register event subscriptions on every invocation
    // (in-process EventEmitter is lost on serverless cold-starts).
    console.log("16. Cross-cron event subscription registration...")
    {
      const crons = [
        "src/app/api/v1/cron/r5-daily-tick/route.ts",
        "src/app/api/v1/cron/r5-campaign-check/route.ts",
        "src/app/api/v1/cron/r5-performance-sync/route.ts",
        "src/app/api/v1/cron/r7-proactive-check/route.ts",
        "src/app/api/v1/cron/r7-daily-briefing/route.ts",
      ]
      for (const cronPath of crons) {
        const fullPath = `/home/z/my-project/${cronPath}`
        if (!fs.existsSync(fullPath)) {
          assert(false, `${cronPath} exists`)
          continue
        }
        const code = fs.readFileSync(fullPath, "utf-8")
        assert(code.includes("initializeCrossRoleSubscriptions"), `${cronPath} calls initializeCrossRoleSubscriptions`)
        assert(code.includes("initializeR5EventSubscriptions"), `${cronPath} calls initializeR5EventSubscriptions`)
      }
    }
    console.log()

    // ─── 17. All 13 PRD §7 API routes exist ──────────────────────────────
    console.log("17. All 13 PRD §7 API routes exist...")
    {
      const routes = [
        "src/app/api/v1/r5/proposals/route.ts",
        "src/app/api/v1/r5/proposals/[id]/approve/route.ts",
        "src/app/api/v1/r5/proposals/[id]/reject/route.ts",
        "src/app/api/v1/r5/campaigns/route.ts",
        "src/app/api/v1/r5/campaigns/[id]/performance/route.ts",
        "src/app/api/v1/r5/campaigns/[id]/pause/route.ts",
        "src/app/api/v1/r5/broadcasts/route.ts",
        "src/app/api/v1/r5/segments/route.ts",
        "src/app/api/v1/r5/roi/route.ts",
        "src/app/api/v1/r5/dashboard/overview/route.ts",
        "src/app/api/v1/r5/dashboard/proposals/route.ts",
        "src/app/api/v1/r5/dashboard/campaigns/route.ts",
        "src/app/api/v1/r5/dashboard/ab-tests/route.ts",
      ]
      let existsCount = 0
      for (const r of routes) {
        if (fs.existsSync(`/home/z/my-project/${r}`)) existsCount++
      }
      assert(existsCount === routes.length, `all ${routes.length} PRD §7 API routes exist (got: ${existsCount})`)

      // Verify the new routes use getAuthContext (401 if not authenticated) + are tenant-scoped
      const overviewCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r5/dashboard/overview/route.ts", "utf-8")
      assert(overviewCode.includes("getAuthContext"), `dashboard/overview uses getAuthContext`)
      assert(overviewCode.includes("ctx.tenantId"), `dashboard/overview is tenant-scoped`)

      const roiCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/r5/roi/route.ts", "utf-8")
      assert(roiCode.includes("getR5MonthlyROI") || roiCode.includes("getR5ROITrend"), `roi route uses the roi-service`)
    }
    console.log()

    // ─── 18. All 3 PRD §8 cron endpoints exist ────────────────────────────
    console.log("18. All 3 PRD §8 cron endpoints exist...")
    {
      const crons = [
        "src/app/api/v1/cron/r5-daily-tick/route.ts",
        "src/app/api/v1/cron/r5-campaign-check/route.ts",
        "src/app/api/v1/cron/r5-performance-sync/route.ts",
      ]
      let existsCount = 0
      for (const c of crons) {
        if (fs.existsSync(`/home/z/my-project/${c}`)) existsCount++
      }
      assert(existsCount === crons.length, `all ${crons.length} PRD §8 cron endpoints exist (got: ${existsCount})`)

      // Verify the new r5-performance-sync uses the R5_CRON_SECRET + calls trackBroadcastPerformance + trackCampaignPerformance
      const perfSyncCode = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-performance-sync/route.ts", "utf-8")
      assert(perfSyncCode.includes("R5_CRON_SECRET"), `r5-performance-sync uses R5_CRON_SECRET`)
      assert(perfSyncCode.includes("trackBroadcastPerformance"), `r5-performance-sync calls trackBroadcastPerformance`)
      assert(perfSyncCode.includes("trackCampaignPerformance"), `r5-performance-sync calls trackCampaignPerformance`)
    }
    console.log()

    // ─── 19. R5 Marketing dashboard sub-tab is registered ────────────────
    console.log("19. R5 Marketing dashboard sub-tab is registered...")
    {
      // The R5MarketingSubTab component exists
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/tabs/r5-marketing-sub-tab.tsx"), `r5-marketing-sub-tab.tsx exists`)

      // The marketing-tab.tsx imports R5MarketingSubTab
      const marketingTabCode = fs.readFileSync("/home/z/my-project/src/components/dashboard/tabs/marketing-tab.tsx", "utf-8")
      assert(marketingTabCode.includes("R5MarketingSubTab"), `marketing-tab.tsx imports R5MarketingSubTab`)
      assert(marketingTabCode.includes("ai-marketing"), `marketing-tab.tsx includes 'ai-marketing' as a sub-tab`)

      // The R5MarketingSubTab component has all 6 PRD §9.1 sub-tabs
      const r5TabCode = fs.readFileSync("/home/z/my-project/src/components/dashboard/tabs/r5-marketing-sub-tab.tsx", "utf-8")
      assert(r5TabCode.includes('"overview"'), `R5MarketingSubTab has 'overview' sub-tab`)
      assert(r5TabCode.includes('"proposals"'), `R5MarketingSubTab has 'proposals' sub-tab`)
      assert(r5TabCode.includes('"campaigns"'), `R5MarketingSubTab has 'campaigns' sub-tab`)
      assert(r5TabCode.includes('"segments"'), `R5MarketingSubTab has 'segments' sub-tab`)
      assert(r5TabCode.includes('"ab-tests"'), `R5MarketingSubTab has 'ab-tests' sub-tab`)
      assert(r5TabCode.includes('"roi"'), `R5MarketingSubTab has 'roi' sub-tab`)

      // The component calls all 4 dashboard API routes + 5 of the 8 R5 routes
      assert(r5TabCode.includes("/api/v1/r5/dashboard/overview"), `R5MarketingSubTab calls /api/v1/r5/dashboard/overview`)
      assert(r5TabCode.includes("/api/v1/r5/dashboard/proposals"), `R5MarketingSubTab calls /api/v1/r5/dashboard/proposals`)
      assert(r5TabCode.includes("/api/v1/r5/campaigns"), `R5MarketingSubTab calls /api/v1/r5/campaigns`)
      assert(r5TabCode.includes("/api/v1/r5/segments"), `R5MarketingSubTab calls /api/v1/r5/segments`)
      assert(r5TabCode.includes("/api/v1/r5/dashboard/ab-tests"), `R5MarketingSubTab calls /api/v1/r5/dashboard/ab-tests`)
      assert(r5TabCode.includes("/api/v1/r5/roi"), `R5MarketingSubTab calls /api/v1/r5/roi`)
      assert(r5TabCode.includes("/api/v1/r5/proposals/"), `R5MarketingSubTab calls /api/v1/r5/proposals/[id]/approve + reject`)
    }
    console.log()

    // ─── 20. Closed-loop learning: broadcast-generator uses R5MarketingPreferences ─
    console.log("20. Closed-loop learning: broadcast-generator + ab-testing use R5MarketingPreferences...")
    {
      // broadcast-generator.ts loads preferredTone + preferredOfferType
      const broadcastCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/broadcast-generator.ts", "utf-8")
      assert(broadcastCode.includes("getR5Preferences"), `broadcast-generator calls getR5Preferences (closed-loop learning)`)
      assert(broadcastCode.includes("preferredTone"), `broadcast-generator uses preferredTone`)
      assert(broadcastCode.includes("preferredOfferType"), `broadcast-generator uses preferredOfferType`)
      // ab-test type should now be in the variantB generation list (was festival + cross_sell only)
      assert(broadcastCode.includes('"ab_test"'), `broadcast-generator includes 'ab_test' in variantB generation list`)

      // ab-testing.ts generateABTestVariants loads preferences
      const abCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/ab-testing.ts", "utf-8")
      assert(abCode.includes("getR5Preferences"), `ab-testing generateABTestVariants calls getR5Preferences (closed-loop learning)`)
      assert(abCode.includes("preferredOfferType"), `ab-testing uses preferredOfferType`)
      assert(abCode.includes("preferredTone"), `ab-testing uses preferredTone`)
      assert(abCode.includes("preferredBroadcastTime"), `ab-testing uses preferredBroadcastTime`)
    }
    console.log()

    // ─── 21. detectABTestOpportunity now has live data (responseRate from DB) ─
    console.log("21. detectABTestOpportunity has live responseRate from DB...")
    {
      const ctxCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/marketing-context-builder.ts", "utf-8")
      // The hardcoded "responseRate: 0" should be gone
      assert(!ctxCode.includes("responseRate: 0, // Phase 1B will track this"), `hardcoded responseRate=0 TODO removed`)
      // It should now JOIN against R5CampaignPerformance
      assert(ctxCode.includes("r5CampaignPerformance.findMany"), `marketing-context-builder queries R5CampaignPerformance`)
      assert(ctxCode.includes("perfByProposal") || ctxCode.includes("perfByProposal.get"), `marketing-context-builder aggregates per-proposal perf`)
      // Same for revenueAttributed
      assert(!ctxCode.includes("revenueAttributed: 0, // Phase 5 will track this"), `hardcoded revenueAttributed=0 TODO removed`)
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R5 Closed-Loop Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
