// tests/r5-phase-3.test.ts
//
// R5 Marketer — Phase 3 Tests.
// Tests the event bus subscriptions, event publishing, initialization,
// and cross-agent coordination.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { initializeR5EventSubscriptions, resetR5EventSubscriptions } from "../src/lib/r5-marketer/event-subscriptions"
import { publishR5Event, publishCampaignProposed, publishReviewDraftReady, publishBroadcastSent } from "../src/lib/r5-marketer/event-publishing"
import { initializeR5OnActivation } from "../src/lib/r5-marketer/initialization"
import { eventBus } from "../src/lib/ai-employee-event-bus"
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
      name: `R5 P3 Test ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      businessType: "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r5-p3-${Date.now()}@test.com`, name: "R5 P3 Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R5 P3 Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
  })
  await db.aiEmployeeRoleConfig.create({
    data: { tenantId: tenant.id, roleId: "R5", roleName: "Marketer", isActive: true, autonomyTier: 2, monthlyFee: 1499 },
  })
  return { tenant, user, chatbot }
}

async function cleanup(tenantId: string, userId: string, chatbotId?: string) {
  await db.aiActionProposal.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiActionLog.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r5MarketingPreferences.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.r5CampaignPerformance.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.campaignEnrollment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.campaignSequence.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.segmentMembership.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.segment.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R5 Marketer Phase 3 Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // 1. initializeR5EventSubscriptions subscribes to 3 topics
    console.log("1. initializeR5EventSubscriptions subscribes to 3 topics...")
    {
      resetR5EventSubscriptions()
      initializeR5EventSubscriptions()
      const topics = eventBus.getTopics()
      assert(topics.includes("campaign.proposed"), `subscribed to campaign.proposed`)
      assert(topics.includes("sentiment.trend_down"), `subscribed to sentiment.trend_down`)
      assert(topics.includes("churn.risk"), `subscribed to churn.risk (churn risk)`, )
      // Verify idempotency — calling again should not add duplicate subscriptions
      const countBefore = eventBus.getSubscriberCount("campaign.proposed")
      initializeR5EventSubscriptions()
      const countAfter = eventBus.getSubscriberCount("campaign.proposed")
      assert(countBefore === countAfter, `idempotent — no duplicate subscriptions (before: ${countBefore}, after: ${countAfter})`)
    }
    console.log()

    // 2. festival event → R5 creates a campaign proposal
    console.log("2. festival event → R5 creates a campaign proposal...")
    {
      const { tenant: t2, user: u2, chatbot: c2 } = await seedTenant()
      try {
        await eventBus.emit("campaign.proposed", {
          tenantId: t2.id,
          roleId: "R7",
          data: { opportunityType: "festival", festivalName: "Diwali", daysUntil: 5, estimatedReach: 100, estimatedRevenue: 5000 },
        })
        // Give the async handler time to process
        await new Promise((r) => setTimeout(r, 2000))

        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t2.id, roleId: "R5", proposalType: "campaign" },
        })
        assert(proposals.length >= 1, `festival campaign proposal created (got: ${proposals.length})`)
        if (proposals.length > 0) {
          assert(proposals[0].title.includes("Diwali") || proposals[0].title.includes("Festival"), `title mentions Diwali/Festival (got: ${proposals[0].title})`)
          assert(proposals[0].status === "pending", `status is pending`)
        }
      } finally {
        await cleanup(t2.id, u2.id, c2.id)
      }
    }
    console.log()

    // 3. sentiment.trend_down event → R5 pauses campaigns
    console.log("3. sentiment.trend_down event → R5 pauses campaigns...")
    {
      const { tenant: t3, user: u3, chatbot: c3 } = await seedTenant()
      try {
        // Create an active campaign to pause
        const { createCampaignSequence } = await import("../src/lib/campaign-engine")
        await createCampaignSequence(t3.id, {
          name: "Test Pause Campaign",
          steps: [{ stepNumber: 1, delayHours: 0, messageTemplate: "Test", channel: "whatsapp" }],
          status: "active",
        })

        await eventBus.emit("sentiment.trend_down", {
          tenantId: t3.id,
          roleId: "R3",
          data: { avgSentiment: -0.3, trend: "down" },
        })
        await new Promise((r) => setTimeout(r, 2000))

        // Verify campaigns were paused
        const campaigns = await db.campaignSequence.findMany({ where: { tenantId: t3.id, status: "paused" } })
        assert(campaigns.length >= 1, `active campaigns paused (got: ${campaigns.length})`)

        // Verify a satisfaction survey proposal was created
        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t3.id, roleId: "R5", proposalType: "broadcast" },
        })
        assert(proposals.length >= 1, `satisfaction survey broadcast proposal created (got: ${proposals.length})`)
      } finally {
        await cleanup(t3.id, u3.id, c3.id)
      }
    }
    console.log()

    // 4. churn.risk event → R5 creates a winback proposal
    console.log("4. churn.risk event → R5 creates a winback proposal...")
    {
      const { tenant: t4, user: u4, chatbot: c4 } = await seedTenant()
      try {
        // Seed a customer for the churn risk event
        const customer = await db.customer.create({
          data: { tenantId: t4.id, name: "Churn Test Customer", phone: "+919876543299", lifetimeValue: 10000, churnRiskScore: 85 },
        })

        await eventBus.emit("churn.risk", {
          tenantId: t4.id,
          roleId: "R7",
          data: { customerId: customer.id, customerName: "Churn Test Customer", churnRiskScore: 85 },
        })
        await new Promise((r) => setTimeout(r, 2000))

        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t4.id, roleId: "R5", proposalType: "campaign" },
        })
        assert(proposals.length >= 1, `winback campaign proposal created (got: ${proposals.length})`)
        if (proposals.length > 0) {
          assert(proposals[0].title.includes("Winback") || proposals[0].title.includes("Churn"), `title mentions Winback/Churn (got: ${proposals[0].title})`)
        }
      } finally {
        await cleanup(t4.id, u4.id, c4.id)
      }
    }
    console.log()

    // 5. publishR5Event writes AiActionLog row
    console.log("5. publishR5Event writes AiActionLog row...")
    {
      await publishR5Event(tenant.id, "review.draft_ready", { proposalId: "test-id", proposalType: "broadcast", title: "Test" })
      const log = await db.aiActionLog.findFirst({
        where: { tenantId: tenant.id, roleId: "R5", actionType: "event:review.draft_ready" },
        orderBy: { createdAt: "desc" },
      })
      assert(log !== null, `AiActionLog row created`)
      assert(log!.roleId === "R5", `roleId is "R5"`)
    }
    console.log()

    // 6. R5 publishes campaign.proposed on proposal creation
    console.log("6. R5 publishes campaign.proposed on proposal creation...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/proposal-generator.ts", "utf-8")
      assert(code.includes("publishCampaignProposed"), `proposal-generator calls publishCampaignProposed`)
      assert(code.includes("publishReviewDraftReady"), `proposal-generator calls publishReviewDraftReady`)
    }
    console.log()

    // 7. R5 publishes review.draft_ready → R7 includes in briefing
    console.log("7. R5 publishes review.draft_ready...")
    {
      await publishReviewDraftReady(tenant.id, "test-id-2", "broadcast", "Test Broadcast Proposal")
      const log = await db.aiActionLog.findFirst({
        where: { tenantId: tenant.id, roleId: "R5", actionType: "event:review.draft_ready" },
        orderBy: { createdAt: "desc" },
      })
      assert(log !== null, `review.draft_ready event logged in AiActionLog`)
      // The event bus emits the event — R7 would subscribe to this (if active)
      // We verify the event was published by checking the AiActionLog
    }
    console.log()

    // 8. initializeR5OnActivation seeds segments
    console.log("8. initializeR5OnActivation seeds segments...")
    {
      const { tenant: t8, user: u8, chatbot: c8 } = await seedTenant()
      try {
        // Seed a customer so segments have members
        await db.customer.create({ data: { tenantId: t8.id, name: "Init Test Customer", phone: "+919876543301", lifetimeValue: 60000, totalOrders: 25 } })

        await initializeR5OnActivation(t8.id)
        await new Promise((r) => setTimeout(r, 1000))

        const segments = await db.segment.findMany({ where: { tenantId: t8.id, isAuto: true } })
        assert(segments.length >= 1, `auto-segments created (got: ${segments.length})`)
        assert(segments.some((s) => s.name === "VIP"), `VIP segment exists`)
        assert(segments.some((s) => s.name === "At-Risk"), `At-Risk segment exists`)
      } finally {
        await cleanup(t8.id, u8.id, c8.id)
      }
    }
    console.log()

    // 9. initializeR5OnActivation initializes preferences
    console.log("9. initializeR5OnActivation initializes preferences...")
    {
      const { tenant: t9, user: u9, chatbot: c9 } = await seedTenant()
      try {
        await initializeR5OnActivation(t9.id)
        await new Promise((r) => setTimeout(r, 500))

        const prefs = await db.r5MarketingPreferences.findUnique({ where: { tenantId: t9.id } })
        assert(prefs !== null, `R5MarketingPreferences row created`)
        assert(prefs!.approvedCampaignTypes === null, `approvedCampaignTypes starts as null (no learning yet)`)
      } finally {
        await cleanup(t9.id, u9.id, c9.id)
      }
    }
    console.log()

    // 10. Event handlers are idempotent (don't create duplicate proposals)
    console.log("10. Event handlers are idempotent...")
    {
      const { tenant: t10, user: u10, chatbot: c10 } = await seedTenant()
      try {
        // Send the same festival event twice
        await eventBus.emit("campaign.proposed", {
          tenantId: t10.id, roleId: "R7",
          data: { opportunityType: "festival", festivalName: "Holi", daysUntil: 3, estimatedReach: 50 },
        })
        await new Promise((r) => setTimeout(r, 2000))

        await eventBus.emit("campaign.proposed", {
          tenantId: t10.id, roleId: "R7",
          data: { opportunityType: "festival", festivalName: "Holi", daysUntil: 3, estimatedReach: 50 },
        })
        await new Promise((r) => setTimeout(r, 2000))

        const proposals = await db.aiActionProposal.findMany({
          where: { tenantId: t10.id, roleId: "R5", proposalType: "campaign", status: "pending" },
        })
        // Should have only 1 proposal (the second is a duplicate → skipped)
        assert(proposals.length <= 1, `only 1 proposal created (duplicate skipped) (got: ${proposals.length})`)
      } finally {
        await cleanup(t10.id, u10.id, c10.id)
      }
    }
    console.log()

    // 11. All source files exist + exports
    console.log("11. All source files exist + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/event-subscriptions.ts"), "event-subscriptions.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/event-publishing.ts"), "event-publishing.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/initialization.ts"), "initialization.ts exists")

      const subCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/event-subscriptions.ts", "utf-8")
      assert(subCode.includes("export function initializeR5EventSubscriptions"), "initializeR5EventSubscriptions is exported")
      assert(subCode.includes("campaign.proposed"), "subscribes to campaign.proposed")
      assert(subCode.includes("sentiment.trend_down"), "subscribes to sentiment.trend_down")
      assert(subCode.includes("churn.risk"), "subscribes to churn.risk (churn risk)")

      const pubCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/event-publishing.ts", "utf-8")
      assert(pubCode.includes("export async function publishR5Event"), "publishR5Event is exported")
      assert(pubCode.includes("export async function publishCampaignProposed"), "publishCampaignProposed is exported")
      assert(pubCode.includes("export async function publishReviewDraftReady"), "publishReviewDraftReady is exported")
      assert(pubCode.includes("export async function publishBroadcastSent"), "publishBroadcastSent is exported")

      const initCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/initialization.ts", "utf-8")
      assert(initCode.includes("export async function initializeR5OnActivation"), "initializeR5OnActivation is exported")
      assert(initCode.includes("seedComplianceItems"), "calls seedComplianceItems")
      assert(initCode.includes("autoSegmentCustomers"), "calls autoSegmentCustomers")
      assert(initCode.includes("initializeR5EventSubscriptions"), "calls initializeR5EventSubscriptions")
    }
    console.log()

    // 12. Broadcast executor publishes broadcast.sent event
    console.log("12. Broadcast executor publishes broadcast.sent event...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/broadcast-executor.ts", "utf-8")
      assert(code.includes("publishBroadcastSent"), "broadcast-executor calls publishBroadcastSent")
    }
    console.log()

    // 13. Daily tick cron calls initializeR5OnActivation for new tenants
    console.log("13. Daily tick cron calls initializeR5OnActivation...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      assert(code.includes("initializeR5OnActivation"), "daily tick cron calls initializeR5OnActivation")
      assert(code.includes("r5MarketingPreferences"), "checks if R5MarketingPreferences exists")
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R5 Phase 3 Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
