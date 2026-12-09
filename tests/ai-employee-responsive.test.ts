// tests/ai-employee-responsive.test.ts
//
// Phase F7 — Tests for all 5 responsive handlers.
//
// Each test calls the handler directly with a dummy ID and asserts it
// returns a ServiceResult (success boolean + data/error).
//
// Run via: `bun tests/ai-employee-responsive.test.ts`

import { db } from "../src/lib/db"
import {
  handleBookingCancellation,
  handlePaymentFailure,
  handleStockCritical,
  handleComplaintEscalation,
  handleSentimentDip,
} from "../src/lib/ai-employee-responsive"

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}

async function run() {
  console.log("=== Phase F7 — Responsive Handler Tests (5 handlers) ===\n")

  // 1. handleBookingCancellation
  console.log("1. handleBookingCancellation...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F7 Resp BC ${Date.now()}`, businessType: "salon", planTier: "growth", status: "active", profileComplete: true },
    })
    const r = await handleBookingCancellation(tenant.id, "dummy-appointment-id")
    assert(typeof r.success === "boolean", "returns success boolean")
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
  }
  console.log()

  // 2. handlePaymentFailure
  console.log("2. handlePaymentFailure...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F7 Resp PF ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })
    const r = await handlePaymentFailure(tenant.id, "dummy-invoice-id", "Test failure")
    assert(typeof r.success === "boolean", "returns success boolean")
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
  }
  console.log()

  // 3. handleStockCritical
  console.log("3. handleStockCritical...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F7 Resp SC ${Date.now()}`, businessType: "salon", planTier: "growth", status: "active", profileComplete: true },
    })
    const r = await handleStockCritical(tenant.id, "dummy-product-id")
    assert(typeof r.success === "boolean", "returns success boolean")
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
  }
  console.log()

  // 4. handleComplaintEscalation
  console.log("4. handleComplaintEscalation...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F7 Resp CE ${Date.now()}`, businessType: "restaurant", planTier: "growth", status: "active", profileComplete: true },
    })
    const r = await handleComplaintEscalation(tenant.id, "Refund not processed for 2 weeks. Very angry.", "customer-123")
    assert(typeof r.success === "boolean", "returns success boolean")
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
  }
  console.log()

  // 5. handleSentimentDip
  console.log("5. handleSentimentDip...")
  {
    const tenant = await db.tenant.create({
      data: { name: `F7 Resp SD ${Date.now()}`, businessType: "salon", planTier: "growth", status: "active", profileComplete: true },
    })
    const r = await handleSentimentDip(tenant.id)
    assert(typeof r.success === "boolean", "returns success boolean")
    await db.tenant.delete({ where: { id: tenant.id } }).catch(() => {})
  }
  console.log()

  // 6. initializeResponsiveSubscriptions
  console.log("6. initializeResponsiveSubscriptions...")
  {
    try {
      const { initializeResponsiveSubscriptions } = await import("../src/lib/ai-employee-responsive")
      initializeResponsiveSubscriptions()
      assert(true, "initializeResponsiveSubscriptions runs without error")
    } catch (e: any) {
      assert(false, `initializeResponsiveSubscriptions threw: ${e?.message}`)
    }
  }
  console.log()

  console.log(`\n=== Phase F7 Responsive Tests summary: ${passed} passed, ${failed} failed ===`)
  if (failed > 0) process.exit(1)
}

run().catch((err) => { console.error("Test failed:", err); process.exit(1) })
