// tests/ai-employee-cross-vertical.test.ts
//
// Phase F2 — Cross-vertical AI Employee test.
//
// Verifies:
//   1. getRolesForIndustry("coaching") returns 7 roles
//   2. getRolesForIndustry("msme") returns 7 roles
//   3. Vertical dispatchers work for non-salon verticals
//   4. COACHING_CONFIG and MSME_CONFIG exist in industry-proactive.ts
//   5. getIndustryProactiveConfig("coaching") returns the coaching config
//   6. getIndustryProactiveConfig("msme") returns the msme config (not retail fallback)
//
// Run via: `bun tests/ai-employee-cross-vertical.test.ts`

import { db } from "../src/lib/db"
import {
  getUpcomingBookings,
  getStockLevels,
  getCustomerFeedback,
  getCustomerLTV,
  getOrderHistory,
} from "../src/lib/ai-employee/vertical-dispatchers"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function run() {
  console.log("=== Phase F2 — Cross-Vertical AI Employee Test ===\n")

  // ─── 1. getRolesForIndustry("coaching") returns 7 ─────────────────────
  console.log("1. getRolesForIndustry('coaching') returns 7 roles...")
  {
    const { getRolesForIndustry } = await import("../src/lib/ai-employee-roles")
    const coachingRoles = getRolesForIndustry("coaching")
    assert(coachingRoles.length === 7, `getRolesForIndustry('coaching') returns 7 roles (got ${coachingRoles.length})`)
  }
  console.log()

  // ─── 2. getRolesForIndustry("msme") returns 7 ──────────────────────────
  console.log("2. getRolesForIndustry('msme') returns 7 roles...")
  {
    const { getRolesForIndustry } = await import("../src/lib/ai-employee-roles")
    const msmeRoles = getRolesForIndustry("msme")
    assert(msmeRoles.length === 7, `getRolesForIndustry('msme') returns 7 roles (got ${msmeRoles.length})`)
  }
  console.log()

  // ─── 3. Vertical dispatchers work for non-salon verticals ─────────────
  console.log("3. Vertical dispatchers work for non-salon verticals...")
  {
    // Create a restaurant tenant
    const restaurant = await db.tenant.create({
      data: { name: `F2 Rest ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })
    const bookings = await getUpcomingBookings(restaurant.id, "restaurant")
    assert(Array.isArray(bookings), "getUpcomingBookings(restaurant) returns array")
    const stock = await getStockLevels(restaurant.id, "restaurant")
    assert(Array.isArray(stock), "getStockLevels(restaurant) returns array")
    const feedback = await getCustomerFeedback(restaurant.id, "restaurant")
    assert(Array.isArray(feedback), "getCustomerFeedback(restaurant) returns array")
    const ltv = await getCustomerLTV(restaurant.id, "restaurant")
    assert(Array.isArray(ltv), "getCustomerLTV(restaurant) returns array")
    const orders = await getOrderHistory(restaurant.id, "restaurant")
    assert(Array.isArray(orders), "getOrderHistory(restaurant) returns array")

    // Create a retail tenant
    const retail = await db.tenant.create({
      data: { name: `F2 Retail ${Date.now()}`, businessType: "retail", planTier: "growth", status: "active", profileComplete: true },
    })
    const retailStock = await getStockLevels(retail.id, "retail")
    assert(Array.isArray(retailStock), "getStockLevels(retail) returns array")
    const retailLTV = await getCustomerLTV(retail.id, "retail")
    assert(Array.isArray(retailLTV), "getCustomerLTV(retail) returns array")

    // Create an electronics tenant
    const electronics = await db.tenant.create({
      data: { name: `F2 Elec ${Date.now()}`, businessType: "electronics", planTier: "growth", status: "active", profileComplete: true },
    })
    const elecStock = await getStockLevels(electronics.id, "electronics")
    assert(Array.isArray(elecStock), "getStockLevels(electronics) returns array")

    // Cleanup
    await db.tenant.delete({ where: { id: restaurant.id } })
    await db.tenant.delete({ where: { id: retail.id } })
    await db.tenant.delete({ where: { id: electronics.id } })
  }
  console.log()

  // ─── 4. COACHING_CONFIG + MSME_CONFIG exist in industry-proactive.ts ──
  console.log("4. COACHING_CONFIG + MSME_CONFIG exist in industry-proactive.ts...")
  {
    const fs = await import("fs")
    const source = fs.readFileSync("./src/lib/industry-proactive.ts", "utf-8")
    assert(source.includes("COACHING_CONFIG"), "COACHING_CONFIG is defined")
    assert(source.includes("MSME_CONFIG"), "MSME_CONFIG is defined")
    assert(source.includes("coaching: COACHING_CONFIG"), "coaching is registered in INDUSTRY_CONFIGS")
    assert(source.includes("msme: MSME_CONFIG"), "msme is registered in INDUSTRY_CONFIGS")
  }
  console.log()

  // ─── 5. getIndustryProactiveConfig returns the right config ──────────
  console.log("5. getIndustryProactiveConfig returns the right config...")
  {
    const { getIndustryProactiveConfig } = await import("../src/lib/industry-proactive")
    const coachingConfig = getIndustryProactiveConfig("coaching")
    assert(coachingConfig.industry === "coaching", `getIndustryProactiveConfig('coaching') returns coaching config (got ${coachingConfig.industry})`)
    assert(coachingConfig.dailyActions.length > 0, "Coaching config has daily actions")

    const msmeConfig = getIndustryProactiveConfig("msme")
    assert(msmeConfig.industry === "msme", `getIndustryProactiveConfig('msme') returns msme config (got ${msmeConfig.industry})`)
    assert(msmeConfig.dailyActions.length > 0, "MSME config has daily actions")
  }
  console.log()

  // ─── 6. All 11 business types have a config ──────────────────────────
  console.log("6. All 11 business types have an industry-proactive config...")
  {
    const { getIndustryProactiveConfig } = await import("../src/lib/industry-proactive")
    const types = ["restaurant", "medical_store", "electronics", "salon", "real_estate", "auto_service", "travel", "retail", "agency", "coaching", "msme"]
    for (const bt of types) {
      const config = getIndustryProactiveConfig(bt)
      assert(config.industry === bt, `getIndustryProactiveConfig('${bt}') returns config with industry='${bt}' (got '${config.industry}')`)
    }
  }
  console.log()

  console.log(`\n=== Phase F2 Cross-Vertical test summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
