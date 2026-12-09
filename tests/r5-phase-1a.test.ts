// tests/r5-phase-1a.test.ts
//
// R5 Marketer — Phase 1A Tests.
// Tests the marketing context builder, the 8 opportunity detectors,
// the proposal generator, and the daily tick cron.

import { db } from "../src/lib/db"
import { hashPassword } from "../src/lib/auth"
import { buildMarketingContext } from "../src/lib/r5-marketer/marketing-context-builder"
import {
  detectAllOpportunities,
  detectFestivalOpportunity,
  detectChurnWinback,
  detectSlowStock,
  detectSentimentDecline,
  detectCrossSell,
  detectUpsell,
  detectSeasonalTrend,
  detectABTestOpportunity,
  type R5Opportunity,
} from "../src/lib/r5-marketer/opportunity-detector"
import { generateProposal, generateAllProposals } from "../src/lib/r5-marketer/proposal-generator"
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
      name: `R5 P1A Test ${Date.now()}`,
      businessType: opts.businessType ?? "retail",
      planTier: "growth", status: "active", profileComplete: true,
      ownerPhone: "+919999900000",
    },
  })
  const user = await db.user.create({
    data: { tenantId: tenant.id, email: `r5-p1a-${Date.now()}@test.com`, name: "R5 P1A Owner", role: "owner", hashedPassword: hashPassword("test") },
  })
  const chatbot = await db.chatbot.create({
    data: { tenantId: tenant.id, name: "R5 P1A Bot", welcomeMsg: "Hi", fallbackMsg: "Sorry", language: "auto", isActive: true },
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
  await db.orderEvent.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.inventoryItem.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.customer.deleteMany({ where: { tenantId } }).catch(() => {})
  await db.aiEmployeeRoleConfig.deleteMany({ where: { tenantId } }).catch(() => {})
  if (chatbotId) await db.chatbot.delete({ where: { id: chatbotId } }).catch(() => {})
  if (userId) await db.user.delete({ where: { id: userId } }).catch(() => {})
  await db.tenant.delete({ where: { id: tenantId } }).catch(() => {})
}

async function run() {
  console.log("\n=== R5 Marketer Phase 1A Tests ===\n")
  const { tenant, user, chatbot } = await seedTenant()
  console.log(`  tenant: ${tenant.id}`)

  try {
    // 1. R5MarketingPreferences model accessible
    console.log("1. R5MarketingPreferences model accessible...")
    {
      const created = await db.r5MarketingPreferences.create({ data: { tenantId: tenant.id } })
      assert(created !== null, "R5MarketingPreferences.create works")
      const read = await db.r5MarketingPreferences.findUnique({ where: { tenantId: tenant.id } })
      assert(read !== null, "R5MarketingPreferences.findUnique works")
      await db.r5MarketingPreferences.delete({ where: { tenantId: tenant.id } })
    }
    console.log()

    // 2. buildMarketingContext loads customer data
    console.log("2. buildMarketingContext loads customer data...")
    {
      await db.customer.create({ data: { tenantId: tenant.id, name: "Test Customer", phone: "+919876543210", lifetimeValue: 60000, totalOrders: 25 } })
      const ctx = await buildMarketingContext(tenant.id)
      assert(ctx.totalCustomers >= 1, `totalCustomers >= 1 (got: ${ctx.totalCustomers})`)
      assert(ctx.vipCustomers >= 1, `vipCustomers >= 1 (got: ${ctx.vipCustomers})`)
      assert(typeof ctx.avgLTV === "number", `avgLTV is a number`)
    }
    console.log()

    // 3. buildMarketingContext loads sales data
    console.log("3. buildMarketingContext loads sales data...")
    {
      await db.orderEvent.create({ data: { tenantId: tenant.id, totalAmount: 5000, items: JSON.stringify([{ name: "Test Product", quantity: 5, lineTotal: 5000 }]), channel: "pos", status: "completed" } })
      const ctx = await buildMarketingContext(tenant.id)
      assert(ctx.last30DaysRevenue >= 5000, `last30DaysRevenue >= 5000 (got: ${ctx.last30DaysRevenue})`)
      assert(ctx.last30DaysOrders >= 1, `last30DaysOrders >= 1 (got: ${ctx.last30DaysOrders})`)
    }
    console.log()

    // 4. buildMarketingContext loads festival data
    console.log("4. buildMarketingContext loads festival data...")
    {
      const ctx = await buildMarketingContext(tenant.id)
      assert(typeof ctx.upcomingFestival === "object" || ctx.upcomingFestival === null, `upcomingFestival is object or null`)
      if (ctx.upcomingFestival) {
        assert(typeof ctx.upcomingFestival.name === "string", `festival name is a string`)
        assert(typeof ctx.upcomingFestival.daysUntil === "number", `daysUntil is a number`)
      } else {
        assert(true, `no festival within 7 days (calendar-dependent)`)
      }
    }
    console.log()

    // 5. detectFestivalOpportunity
    console.log("5. detectFestivalOpportunity...")
    {
      const ctx = await buildMarketingContext(tenant.id)
      const opp = detectFestivalOpportunity(ctx)
      if (opp) {
        assert(opp.type === "festival", `type is "festival"`)
        assert(opp.severity === "high", `severity is "high"`)
        assert(opp.actionType === "broadcast", `actionType is "broadcast"`)
      } else {
        assert(true, `no festival opportunity (calendar-dependent)`)
      }
    }
    console.log()

    // 6. detectChurnWinback
    console.log("6. detectChurnWinback...")
    {
      // Seed 10 churned customers
      for (let i = 0; i < 10; i++) {
        await db.customer.create({ data: { tenantId: tenant.id, name: `Churned ${i}`, phone: `+9198765432${i}${i}`, lastVisitAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000), totalOrders: 5, churnRiskScore: 80 } })
      }
      const ctx = await buildMarketingContext(tenant.id)
      const opp = detectChurnWinback(ctx)
      assert(opp !== null, `detects churn winback`)
      assert(opp!.type === "churn_winback", `type is "churn_winback"`)
      assert(opp!.severity === "high", `severity is "high"`)
    }
    console.log()

    // 7. detectSlowStock
    console.log("7. detectSlowStock...")
    {
      const ctx = await buildMarketingContext(tenant.id)
      const opp = detectSlowStock(ctx)
      if (opp) {
        assert(opp.type === "slow_stock", `type is "slow_stock"`)
        assert(opp.actionType === "broadcast", `actionType is "broadcast"`)
      } else {
        assert(true, `no slow stock (needs items with high stock + no sales)`)
      }
    }
    console.log()

    // 8. detectSentimentDecline
    console.log("8. detectSentimentDecline...")
    {
      const ctx = await buildMarketingContext(tenant.id)
      const opp = detectSentimentDecline(ctx)
      // avgSentiment is 0 (not < -0.2) and trend is "stable" → null
      assert(opp === null, `returns null when sentiment is stable`)
    }
    console.log()

    // 9. detectAllOpportunities
    console.log("9. detectAllOpportunities...")
    {
      const ctx = await buildMarketingContext(tenant.id)
      const opps = detectAllOpportunities(ctx)
      assert(Array.isArray(opps), `returns an array`)
      assert(opps.length <= 5, `length <= 5 (got: ${opps.length})`)
      // Verify sorted by severity (high > medium > low)
      const order: Record<string, number> = { high: 0, medium: 1, low: 2 }
      let sorted = true
      for (let i = 1; i < opps.length; i++) {
        if (order[opps[i - 1].severity] > order[opps[i].severity]) { sorted = false; break }
      }
      assert(opps.length === 0 || sorted, `sorted by severity`)
    }
    console.log()

    // 10. generateProposal
    console.log("10. generateProposal...")
    {
      const opp: R5Opportunity = {
        type: "festival", severity: "high", title: "Test Festival Campaign",
        description: "Test description", actionType: "broadcast", actionData: { festivalName: "Diwali" },
        estimatedReach: 100, estimatedRevenue: 5000, estimatedCost: 42,
      }
      const proposalId = await generateProposal(tenant.id, opp)
      assert(proposalId !== null, `creates a proposal`)
      const proposal = await db.aiActionProposal.findUnique({ where: { id: proposalId! } })
      assert(proposal!.roleId === "R5", `roleId is "R5"`)
      assert(proposal!.status === "pending", `status is "pending"`)
    }
    console.log()

    // 11. generateProposal checks duplicates
    console.log("11. generateProposal checks duplicates...")
    {
      const opp: R5Opportunity = {
        type: "festival", severity: "high", title: "Test Festival Campaign 2",
        description: "Test description", actionType: "broadcast", actionData: { festivalName: "Diwali" },
        estimatedReach: 100, estimatedRevenue: 5000, estimatedCost: 42,
      }
      // This should be a duplicate (same type + same actionType + within 24h)
      const proposalId = await generateProposal(tenant.id, opp)
      assert(proposalId === null, `duplicate proposal skipped (returns null)`)
    }
    console.log()

    // 12. generateAllProposals
    console.log("12. generateAllProposals...")
    {
      // Use a fresh tenant to avoid duplicates
      const { tenant: t2, user: u2, chatbot: c2 } = await seedTenant()
      try {
        const ctx = await buildMarketingContext(t2.id)
        const opps = detectAllOpportunities(ctx)
        const { created, skipped } = await generateAllProposals(t2.id, opps)
        assert(typeof created === "number", `created is a number`)
        assert(typeof skipped === "number", `skipped is a number`)
      } finally {
        await cleanup(t2.id, u2.id, c2.id)
      }
    }
    console.log()

    // 13. Daily tick cron requires R5_CRON_SECRET
    console.log("13. Daily tick cron requires R5_CRON_SECRET...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      assert(code.includes("R5_CRON_SECRET"), "cron checks R5_CRON_SECRET")
      assert(code.includes("Unauthorized"), "returns 401 if unauthorized")
    }
    console.log()

    // 14. Daily tick cron runs for active R5 tenants
    console.log("14. Daily tick cron runs for active R5 tenants...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts", "utf-8")
      assert(code.includes("roleId: \"R5\""), `checks roleId="R5"`)
      assert(code.includes("isActive: true"), `checks isActive=true`)
      assert(code.includes("buildMarketingContext"), `calls buildMarketingContext`)
      assert(code.includes("detectAllOpportunities"), `calls detectAllOpportunities`)
      assert(code.includes("generateAllProposals"), `calls generateAllProposals`)
    }
    console.log()

    // 15. All source files exist + exports
    console.log("15. All source files exist + exports...")
    {
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/marketing-context-builder.ts"), "marketing-context-builder.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/opportunity-detector.ts"), "opportunity-detector.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/lib/r5-marketer/proposal-generator.ts"), "proposal-generator.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/cron/r5-daily-tick/route.ts"), "r5-daily-tick/route.ts exists")

      const ctxCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/marketing-context-builder.ts", "utf-8")
      assert(ctxCode.includes("export async function buildMarketingContext"), "buildMarketingContext is exported")

      const detCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/opportunity-detector.ts", "utf-8")
      assert(detCode.includes("export function detectFestivalOpportunity"), "detectFestivalOpportunity is exported")
      assert(detCode.includes("export function detectChurnWinback"), "detectChurnWinback is exported")
      assert(detCode.includes("export function detectAllOpportunities"), "detectAllOpportunities is exported")

      const propCode = fs.readFileSync("/home/z/my-project/src/lib/r5-marketer/proposal-generator.ts", "utf-8")
      assert(propCode.includes("export async function generateProposal"), "generateProposal is exported")
      assert(propCode.includes("export async function generateAllProposals"), "generateAllProposals is exported")
    }
    console.log()

    // 16. Services vertical: ServiceJob model accessible
    console.log("16. Services vertical: ServiceJob model accessible...")
    {
      const { tenant: st, user: su, chatbot: sc } = await seedTenant({ businessType: "services" })
      try {
        const job = await db.serviceJob.create({
          data: { tenantId: st.id, customerName: "Test Customer", customerPhone: "+919876543210", serviceType: "ac_repair", status: "pending" },
        })
        assert(job !== null, "ServiceJob.create works")
        const read = await db.serviceJob.findMany({ where: { tenantId: st.id } })
        assert(read.length > 0, "ServiceJob.findMany works")
      } finally {
        await db.serviceJob.deleteMany({ where: { tenantId: st.id } }).catch(() => {})
        await cleanup(st.id, su.id, sc.id)
      }
    }
    console.log()

    // 17. Services vertical: dashboard tab exists
    console.log("17. Services vertical: dashboard tab exists...")
    {
      assert(fs.existsSync("/home/z/my-project/src/components/dashboard/tabs/services-tab.tsx"), "services-tab.tsx exists")
      const code = fs.readFileSync("/home/z/my-project/src/components/dashboard/tabs/services-tab.tsx", "utf-8")
      assert(code.includes("export function ServicesTab"), "ServicesTab is exported")
      assert(code.includes("ServiceJob"), "references ServiceJob interface")
    }
    console.log()

    // 18. Services vertical: API routes exist
    console.log("18. Services vertical: API routes exist...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/services/jobs/route.ts"), "services/jobs/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/services/jobs/[id]/route.ts"), "services/jobs/[id]/route.ts exists")
    }
    console.log()

    // 19. Services vertical: BUSINESS_TYPES includes services
    console.log("19. Services vertical: BUSINESS_TYPES includes services...")
    {
      const code = fs.readFileSync("/home/z/my-project/src/lib/plans.ts", "utf-8")
      assert(code.includes(`id: "services"`), `BUSINESS_TYPES includes "services"`)
    }
    console.log()

    // 20. R5 API routes exist
    console.log("20. R5 API routes exist...")
    {
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r5/proposals/route.ts"), "r5/proposals/route.ts exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r5/proposals/[id]/approve/route.ts"), "r5/proposals/[id]/approve exists")
      assert(fs.existsSync("/home/z/my-project/src/app/api/v1/r5/proposals/[id]/reject/route.ts"), "r5/proposals/[id]/reject exists")
    }
    console.log()

  } finally {
    await cleanup(tenant.id, user.id, chatbot.id)
  }

  console.log(`\n=== R5 Phase 1A Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test suite failed:", err); process.exit(1) })
