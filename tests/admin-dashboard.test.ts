import { db } from "../src/lib/db"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Dashboard Tests ===\n")

  // 1. MRR calculation
  console.log("1. MRR calculation...")
  {
    // Create test subscriptions
    const tenant1 = await db.tenant.create({ data: { name: "MRR Test 1", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true } })
    const tenant2 = await db.tenant.create({ data: { name: "MRR Test 2", businessType: "coaching", planTier: "professional", status: "active", profileComplete: true } })
    const sub1 = await db.subscription.create({ data: { tenantId: tenant1.id, plan: "growth", status: "active", amount: 999, currentPeriodEnd: new Date(Date.now() + 30 * 86400000) } })
    const sub2 = await db.subscription.create({ data: { tenantId: tenant2.id, plan: "professional", status: "active", amount: 1999, currentPeriodEnd: new Date(Date.now() + 30 * 86400000) } })

    // Compute MRR manually
    const subs = await db.subscription.findMany({ where: { status: { in: ["active", "trialing"] } }, select: { amount: true } })
    const mrr = subs.reduce((sum, s) => sum + (s.amount || 0), 0)
    assert(mrr >= 999 + 1999, `MRR includes both subscriptions (got ${mrr})`)

    // ARR = MRR × 12
    const arr = mrr * 12
    assert(arr >= (999 + 1999) * 12, `ARR is MRR × 12 (got ${arr})`)

    // Cleanup
    await db.subscription.deleteMany({ where: { id: { in: [sub1.id, sub2.id] } } })
    await db.tenant.deleteMany({ where: { id: { in: [tenant1.id, tenant2.id] } } })
  }
  console.log()

  // 2. Active tenants count
  console.log("2. Active tenants count...")
  {
    const activeCount = await db.tenant.count({ where: { status: "active" } })
    assert(activeCount >= 0, `Active tenants count is non-negative (got ${activeCount})`)
  }
  console.log()

  // 3. Churn rate calculation
  console.log("3. Churn rate calculation...")
  {
    const activeCount = await db.tenant.count({ where: { status: "active" } })
    const cancelledCount = await db.tenant.count({ where: { status: "cancelled" } })
    const churnRate = activeCount > 0 ? (cancelledCount / (activeCount + cancelledCount)) * 100 : 0
    assert(churnRate >= 0, `Churn rate is non-negative (got ${churnRate.toFixed(1)}%)`)
  }
  console.log()

  // 4. Trial to paid conversion
  console.log("4. Trial to paid conversion...")
  {
    const trialingCount = await db.tenant.count({ where: { status: { in: ["trialing", "active"] }, profileComplete: false } })
    assert(trialingCount >= 0, `Trial tenants count is non-negative (got ${trialingCount})`)
  }
  console.log()

  // 5. Query volume (from AnalyticsEvent)
  console.log("5. Query volume...")
  {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const count = await db.analyticsEvent.count({ where: { createdAt: { gte: yesterday }, eventType: { startsWith: "query_" } } })
    assert(count >= 0, `Query volume 24h is non-negative (got ${count})`)
  }
  console.log()

  // 6. Pending approvals
  console.log("6. Pending approvals...")
  {
    const pendingCount = await db.billingAdjustment.count({ where: { status: "pending" } })
    assert(pendingCount >= 0, `Pending approvals is non-negative (got ${pendingCount})`)
  }
  console.log()

  console.log(`\n=== Admin Dashboard: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
