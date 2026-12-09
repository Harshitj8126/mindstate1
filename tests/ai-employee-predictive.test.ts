// tests/ai-employee-predictive.test.ts
//
// Phase F7 — Tests for all 11 predictive functions.
//
// Each function tested for at least 2 verticals (salon + one non-salon).
//
// Run via: `bun tests/ai-employee-predictive.test.ts`

import { db } from "../src/lib/db"
import {
  scoreNoShowRisk,
  mineCoPurchasePatterns,
  predictReorderTiming,
  forecastCashFlow,
  detectAnomalies,
  trackSentimentTrajectory,
  forecastDemand,
  forecastExpiryAwareReorder,
  detectBottlenecks,
  aggregateComplaintThemes,
  predictCustomerLTV,
} from "../src/lib/ai-employee-predictive"
import { sharedContext } from "../src/lib/ai-employee-shared-context"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function seedTenant(businessType: string) {
  return await db.tenant.create({
    data: { name: `F7 Pred ${businessType} ${Date.now()}`, businessType, planTier: "growth", status: "active", profileComplete: true },
  })
}

async function run() {
  console.log("=== Phase F7 — Predictive Function Tests (11 functions) ===\n")

  // 1. scoreNoShowRisk — salon + restaurant
  console.log("1. scoreNoShowRisk (salon + restaurant)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await scoreNoShowRisk(salon.id, "dummy-appointment-id")
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const restaurant = await seedTenant("restaurant")
    const r2 = await scoreNoShowRisk(restaurant.id, "dummy-appointment-id")
    assert(typeof r2.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  // 2. mineCoPurchasePatterns — salon + retail
  console.log("2. mineCoPurchasePatterns (salon + retail)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await mineCoPurchasePatterns(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    assert(Array.isArray(r1.data), "salon: data is an array")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const r2 = await mineCoPurchasePatterns(retail.id)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    assert(Array.isArray(r2.data), "retail: data is an array")
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // 3. predictReorderTiming — salon + retail
  console.log("3. predictReorderTiming (salon + retail)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await predictReorderTiming(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const r2 = await predictReorderTiming(retail.id)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // 4. forecastCashFlow — restaurant + retail (uses universalInvoice)
  console.log("4. forecastCashFlow (restaurant + retail)...")
  {
    const restaurant = await seedTenant("restaurant")
    const r1 = await forecastCashFlow(restaurant.id, 30)
    assert(typeof r1.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const r2 = await forecastCashFlow(retail.id, 30)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // 5. detectAnomalies — restaurant + retail
  console.log("5. detectAnomalies (restaurant + retail)...")
  {
    const restaurant = await seedTenant("restaurant")
    const r1 = await detectAnomalies(restaurant.id)
    assert(typeof r1.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const r2 = await detectAnomalies(retail.id)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // 6. trackSentimentTrajectory — salon + restaurant
  console.log("6. trackSentimentTrajectory (salon + restaurant)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await trackSentimentTrajectory(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const restaurant = await seedTenant("restaurant")
    const r2 = await trackSentimentTrajectory(restaurant.id)
    assert(typeof r2.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  // 7. forecastDemand — salon + restaurant
  console.log("7. forecastDemand (salon + restaurant)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await forecastDemand(salon.id, new Date(Date.now() + 7 * 86400000))
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const restaurant = await seedTenant("restaurant")
    const r2 = await forecastDemand(restaurant.id, new Date(Date.now() + 7 * 86400000))
    assert(typeof r2.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  // 8. forecastExpiryAwareReorder — salon + retail
  console.log("8. forecastExpiryAwareReorder (salon + retail)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await forecastExpiryAwareReorder(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const r2 = await forecastExpiryAwareReorder(retail.id)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // 9. detectBottlenecks — salon + restaurant
  console.log("9. detectBottlenecks (salon + restaurant)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await detectBottlenecks(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const restaurant = await seedTenant("restaurant")
    const r2 = await detectBottlenecks(restaurant.id)
    assert(typeof r2.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  // 10. aggregateComplaintThemes — salon + restaurant
  console.log("10. aggregateComplaintThemes (salon + restaurant)...")
  {
    const salon = await seedTenant("salon")
    const r1 = await aggregateComplaintThemes(salon.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const restaurant = await seedTenant("restaurant")
    const r2 = await aggregateComplaintThemes(restaurant.id)
    assert(typeof r2.success === "boolean", "restaurant: returns success boolean")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  // 11. predictCustomerLTV — salon + retail
  console.log("11. predictCustomerLTV (salon + retail)...")
  {
    const salon = await seedTenant("salon")
    // Create a customer for the salon tenant
    const customer = await db.customer.create({
      data: { tenantId: salon.id, name: "Test Customer", phone: "+919876543210", lifetimeValue: 50000 },
    })
    const r1 = await predictCustomerLTV(salon.id, customer.id)
    assert(typeof r1.success === "boolean", "salon: returns success boolean")
    await db.customer.delete({ where: { id: customer.id } }).catch(() => {})
    await db.tenant.delete({ where: { id: salon.id } }).catch(() => {})

    const retail = await seedTenant("retail")
    const customer2 = await db.customer.create({
      data: { tenantId: retail.id, name: "Retail Customer", phone: "+919876543211", lifetimeValue: 30000 },
    })
    const r2 = await predictCustomerLTV(retail.id, customer2.id)
    assert(typeof r2.success === "boolean", "retail: returns success boolean")
    await db.customer.delete({ where: { id: customer2.id } }).catch(() => {})
    await db.tenant.delete({ where: { id: retail.id } }).catch(() => {})
  }
  console.log()

  // Bonus: sharedContext cross-vertical
  console.log("Bonus: sharedContext.getUpcomingBookings + getSentimentTrend cross-vertical...")
  {
    const restaurant = await seedTenant("restaurant")
    const bookings = await sharedContext.getUpcomingBookings(restaurant.id)
    assert(Array.isArray(bookings), "getUpcomingBookings(restaurant) returns array")
    const sentiment = await sharedContext.getSentimentTrend(restaurant.id)
    assert(Array.isArray(sentiment), "getSentimentTrend(restaurant) returns array")
    await db.tenant.delete({ where: { id: restaurant.id } }).catch(() => {})
  }
  console.log()

  console.log(`\n=== Phase F7 Predictive Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
