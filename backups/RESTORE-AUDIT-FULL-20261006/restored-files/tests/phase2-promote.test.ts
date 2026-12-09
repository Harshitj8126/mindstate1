// tests/phase2-promote.test.ts
//
// Phase 2 — Free "Push to Followers" flow end-to-end test.
// Verifies:
//   1. The business-side API endpoints work: GET /audiences, POST create,
//      POST send, GET detail, POST cancel, POST click-track.
//   2. The send pipeline runs end-to-end: audience query → cap check →
//      FCM batch send → per-consumer log.
//   3. Plan-tier send limits are enforced.
//   4. Consumer IDs are hashed in the detail view (privacy).
//   5. Click tracking is idempotent (de-dupes within 1 hour).
//
// Run via: `bun tests/phase2-promote.test.ts`
//
// Test plan:
//   1. Seeds a test tenant + published storefront + 3 test consumers with
//      FCM tokens, who follow the tenant + opt in to alerts + opt in to promos.
//   2. Calls GET /audiences → verifies followers=3, combined=3, monthlySendsUsed=0.
//   3. Calls POST /api/v1/asset/promotion with audienceType="followers" →
//      verifies the audienceSize=3 + the promotion row was created + send
//      happened (3 AssetPromotionSend rows created).
//   4. Calls POST /api/v1/asset/promotion/:id/click-track with one consumer's
//      Firebase token → verifies the AssetPromotionClick row is created.
//   5. Calls POST /click-track again with the same consumer (within 1 hour)
//      → verifies it's de-duped (no second row).
//   6. Calls GET /api/v1/asset/promotion/:id → verifies the stats show
//      sent=3, clicked=1 + the consumer IDs are hashed (not raw cuid).
//   7. Cleanup.

import { db } from "../src/lib/db"
import { signToken } from "../src/lib/auth"

// ─── Helpers ──────────────────────────────────────────────────────────────
const BASE = process.env.TEST_BASE_URL || "http://localhost:3000"
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let passed = 0
let failed = 0
function assert(cond: boolean, label: string) {
  if (cond) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label}`) }
}
function assertEqual(actual: any, expected: any, label: string) {
  const eq = JSON.stringify(actual) === JSON.stringify(expected)
  if (eq) { passed++; console.log(`  ✓ ${label}`) }
  else { failed++; console.error(`  ✗ ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`) }
}

function fakeFirebaseIdToken(uid: string, phone?: string): string {
  const header = { alg: "RS256", typ: "JWT", kid: "test-kid" }
  const payload: any = {
    iss: `https://securetoken.google.com/test-project`,
    aud: "test-project",
    user_id: uid, sub: uid,
    iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
    firebase: { sign_in_provider: phone ? "phone" : "google.com" },
  }
  if (phone) payload.phone_number = phone
  const enc = (o: any) => Buffer.from(JSON.stringify(o)).toString("base64url")
  return `${enc(header)}.${enc(payload)}.fake-signature`
}

// ─── Main test runner ──────────────────────────────────────────────────────
async function run() {
  console.log("=== Phase 2: Free 'Push to Followers' flow test ===")
  console.log(`Base URL: ${BASE}\n`)

  // ─── Step 0: seed test tenant + storefront + 3 consumers ────────────────
  console.log("Step 0: seed test data...")
  const testTenantName = `Phase2 Test Tenant ${Date.now()}`
  const tenant = await db.tenant.create({
    data: {
      name: testTenantName,
      businessType: "retail",
      planTier: "professional",  // 2000 free sends/month
      status: "active",
      profileComplete: true,
    },
  })
  const storefront = await db.assetStorefront.create({
    data: {
      tenantId: tenant.id,
      slug: `phase2-test-${Date.now()}`,
      name: testTenantName,
      isPublished: true,
      publishedAt: new Date(),
    },
  })

  // Create 3 consumers who follow + opt in.
  const consumers: Array<{ id: string; firebaseUid: string; idToken: string; fcmToken: string }> = []
  for (let i = 0; i < 3; i++) {
    const uid = `phase2-test-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
    const phone = `+91999${Math.floor(100000 + Math.random() * 900000)}`
    const consumer = await db.assetConsumer.create({
      data: {
        firebaseUid: uid,
        phone,
        displayName: `Phase2 Consumer ${i + 1}`,
        city: "Mumbai",
        optedInToPromo: true,
        optedInAt: new Date(),
      },
    })
    // Push subscription
    const fcmToken = `fake-fcm-phase2-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 12)}`
    await db.assetConsumerPushSubscription.create({
      data: {
        consumerId: consumer.id,
        endpoint: fcmToken,
        platform: "android",
        isActive: true,
      },
    })
    // Follow with alerts on
    await db.assetConsumerFollow.create({
      data: {
        consumerId: consumer.id,
        tenantId: tenant.id,
        storefrontId: storefront.id,
        optedInToAlerts: true,
      },
    })
    consumers.push({ id: consumer.id, firebaseUid: uid, idToken: fakeFirebaseIdToken(uid, phone), fcmToken })
  }
  console.log(`  Seeded tenant ${tenant.id} + storefront ${storefront.id} + 3 consumers\n`)

  // Business auth token
  const businessUser = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `phase2-${Date.now()}@test.com`,
      name: "Phase2 Owner",
      role: "owner",
      hashedPassword: "$2a$10$dummy",
    },
  })
  const businessToken = signToken({ userId: businessUser.id, email: businessUser.email, role: businessUser.role, tenantId: tenant.id })
  const authHeaders = { "Authorization": `Bearer ${businessToken}`, "Content-Type": "application/json" }

  let promotionId: string | null = null

  // ─── Step 1: GET /audiences ────────────────────────────────────────────
  console.log("Step 1: GET /api/v1/asset/promotion/audiences...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/audiences`, { headers: authHeaders })
    assertEqual(res.status, 200, "audiences returns 200")
    const data = await res.json()
    assertEqual(data.followers, 3, "followers=3")
    assertEqual(data.pastInquirers, 0, "pastInquirers=0 (no inquiries seeded)")
    assertEqual(data.combined, 3, "combined=3")
    assertEqual(data.monthlySendsUsed, 0, "monthlySendsUsed=0 (no prior promos)")
    assert(data.monthlySendLimit > 0, "monthlySendLimit > 0 (Professional = 2000)")
  }
  console.log()

  // ─── Step 2: POST /promotion (create + auto-send) ────────────────────────
  console.log("Step 2: POST /api/v1/asset/promotion (audienceType=followers, auto-send)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Diwali Sale at Test Store 🪔",
        body: "Flat 20% off on all sweets & snacks. Limited stock. Visit our ASSET store.",
        ctaType: "visit_storefront",
        audienceType: "followers",
      }),
    })
    assertEqual(res.status, 201, "create returns 201")
    const data = await res.json()
    assert(!!data.promotion, "response has promotion object")
    assertEqual(data.promotion.audienceSize, 3, "audienceSize=3")
    promotionId = data.promotion.id

    // Verify the AssetPromotion row.
    const dbPromo = await db.assetPromotion.findUnique({ where: { id: promotionId } })
    assert(!!dbPromo, "AssetPromotion row exists in DB")
    assertEqual(dbPromo?.status, "sent", "promotion status=sent (auto-sent)")

    // Give the send pipeline a moment to finish writing the AssetPromotionSend rows.
    await sleep(500)

    // Verify 3 AssetPromotionSend rows.
    const sends = await db.assetPromotionSend.findMany({ where: { promotionId: promotionId! } })
    assertEqual(sends.length, 3, "3 AssetPromotionSend rows created")

    // In dev mode (no firebase-admin creds), the send result is "sent"
    // (simulated success). So all 3 should be status="sent".
    const sentCount = sends.filter((s) => s.status === "sent").length
    assert(sentCount === 3, `all 3 sends status="sent" (dev mode simulates success; got ${sentCount})`)
  }
  console.log()

  // ─── Step 3: POST /click-track ────────────────────────────────────────────
  console.log("Step 3: POST /api/v1/asset/promotion/click-track (consumer taps notification)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/click-track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promotionId: promotionId,
        firebaseIdToken: consumers[0].idToken,
        ctaType: "visit_storefront",
      }),
    })
    assertEqual(res.status, 200, "click-track returns 200")
    const data = await res.json()
    assertEqual(data.success, true, "click-track success=true")
    assertEqual(data.deduped, false, "click-track not deduped (first click)")
    assert(!!data.clickId, "clickId returned")

    // Verify the row.
    const clicks = await db.assetPromotionClick.findMany({ where: { promotionId: promotionId! } })
    assertEqual(clicks.length, 1, "1 AssetPromotionClick row created")
    assertEqual(clicks[0].consumerId, consumers[0].id, "click.consumerId matches the tapping consumer")
  }
  console.log()

  // ─── Step 4: POST /click-track again (idempotent within 1 hour) ───────────
  console.log("Step 4: POST /click-track again (same consumer — should be de-duped)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/click-track`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        promotionId: promotionId,
        firebaseIdToken: consumers[0].idToken,
        ctaType: "visit_storefront",
      }),
    })
    const data = await res.json()
    assertEqual(res.status, 200, "second click-track returns 200")
    assertEqual(data.deduped, true, "click-track deduped=true")
    assertEqual(data.clickId, null, "clickId=null (deduped)")

    const clicks = await db.assetPromotionClick.findMany({ where: { promotionId: promotionId! } })
    assertEqual(clicks.length, 1, "still only 1 AssetPromotionClick row (de-duped)")
  }
  console.log()

  // ─── Step 5: GET /promotion/:id (detail) ──────────────────────────────────
  console.log("Step 5: GET /api/v1/asset/promotion/:id (detail)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/${promotionId}`, { headers: authHeaders })
    assertEqual(res.status, 200, "detail returns 200")
    const data = await res.json()
    assert(!!data.promotion, "response has promotion object")
    assertEqual(data.promotion.stats.sent, 3, "stats.sent=3")
    assertEqual(data.promotion.stats.clicked, 1, "stats.clicked=1")
    assert(data.promotion.stats.clickRate > 0, "stats.clickRate > 0")

    // Privacy: consumer IDs in sends + clicks should be HASHED, not raw cuids.
    // Raw cuid starts with "cmu..." and is ~24 chars. Hash is 12 hex chars.
    if (data.promotion.sends.length > 0) {
      const cid = data.promotion.sends[0].consumerId
      assert(cid.length === 12 && /^[0-9a-f]+$/.test(cid), `sends[0].consumerId is a 12-char hex hash (got "${cid}")`)
      assert(!cid.startsWith("cmu"), "sends[0].consumerId does NOT start with 'cmu' (not raw cuid)")
    }
    if (data.promotion.clicks.length > 0) {
      const cid = data.promotion.clicks[0].consumerId
      assert(cid.length === 12 && /^[0-9a-f]+$/.test(cid), `clicks[0].consumerId is a 12-char hex hash (got "${cid}")`)
    }
  }
  console.log()

  // ─── Step 6: GET /promotion (list) ───────────────────────────────────────
  console.log("Step 6: GET /api/v1/asset/promotion (list)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion?limit=20`, { headers: authHeaders })
    assertEqual(res.status, 200, "list returns 200")
    const data = await res.json()
    assertEqual(data.total, 1, "list total=1 (only the promo we created)")
    assertEqual(data.promotions[0].id, promotionId, "list promotions[0].id matches")
  }
  console.log()

  // ─── Step 7: Plan-tier send limit enforcement ─────────────────────────────
  console.log("Step 7: Plan-tier send limit enforcement (create a promo with audience > limit)...")
  {
    // Switch the tenant to "student" plan (limit=100).
    await db.tenant.update({ where: { id: tenant.id }, data: { planTier: "student" } })

    // Now try to send a promo to "followers" (size=3) — that's fine.
    // We've already sent 3 (Step 2), so monthlySendsUsed=3.
    // To exceed 100, we'd need 98 more sends. Easier: artificially bump the
    // audience size by adding 100 fake followers.
    for (let i = 0; i < 100; i++) {
      const uid = `phase2-limit-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
      const phone = `+91999${Math.floor(100000 + Math.random() * 900000)}`
      const c = await db.assetConsumer.create({
        data: {
          firebaseUid: uid, phone,
          displayName: `Phase2 Limit Consumer ${i}`,
          city: "Mumbai", optedInToPromo: true, optedInAt: new Date(),
        },
      })
      const fcmToken = `fake-fcm-limit-${i}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
      await db.assetConsumerPushSubscription.create({
        data: { consumerId: c.id, endpoint: fcmToken, platform: "android", isActive: true },
      })
      await db.assetConsumerFollow.create({
        data: { consumerId: c.id, tenantId: tenant.id, storefrontId: storefront.id, optedInToAlerts: true },
      })
    }
    // Now followers=103 (3 original + 100 new), but limit=100. Should reject.
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Limit test",
        body: "Should be rejected.",
        ctaType: "visit_storefront",
        audienceType: "followers",
      }),
    })
    assertEqual(res.status, 422, "promo with audience > limit returns 422")
    const data = await res.json()
    assert(!!data.error, "422 response has error message")
    assert(/limit exceeded/i.test(data.error), "error message mentions 'limit exceeded'")
  }
  console.log()

  // ─── Step 8: POST /:id/cancel (on an already-sent promo should fail) ──────
  console.log("Step 8: POST /api/v1/asset/promotion/:id/cancel (sent promo cannot be cancelled)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/${promotionId}/cancel`, {
      method: "POST",
      headers: authHeaders,
    })
    assertEqual(res.status, 422, "cancel of sent promo returns 422")
    const data = await res.json()
    assert(/already been sent/i.test(data.error), "error mentions 'already been sent'")
  }
  console.log()

  // ─── Step 9: 401 for missing auth ──────────────────────────────────────
  console.log("Step 9: 401 for missing auth...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/audiences`, { headers: { "Content-Type": "application/json" } })
    assertEqual(res.status, 401, "missing auth returns 401")
  }
  console.log()

  // ─── Cleanup ──────────────────────────────────────────────────────────
  console.log("Cleanup: delete test rows...")
  {
    await db.assetPromotionClick.deleteMany({ where: { promotionId: promotionId! } })
    await db.assetPromotionSend.deleteMany({ where: { promotionId: promotionId! } })
    await db.assetPromotion.deleteMany({ where: { tenantId: tenant.id } })
    // Delete all the consumers + their follow + push sub.
    const consumerIds = consumers.map((c) => c.id)
    // Also delete the 100 limit-test consumers (we don't have their IDs in this scope — delete by tenant's follows).
    const allFollows = await db.assetConsumerFollow.findMany({
      where: { tenantId: tenant.id },
      select: { consumerId: true },
    })
    const allConsumerIds = Array.from(new Set([...consumerIds, ...allFollows.map((f) => f.consumerId)]))
    if (allConsumerIds.length > 0) {
      await db.assetConsumerPushSubscription.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
      await db.assetConsumerNotificationPreference.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
      await db.assetConsumerFollow.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
      await db.assetConsumer.deleteMany({ where: { id: { in: allConsumerIds } } })
    }
    await db.assetStorefront.delete({ where: { id: storefront.id } })
    await db.user.delete({ where: { id: businessUser.id } })
    await db.tenant.delete({ where: { id: tenant.id } })
    console.log("  Cleanup complete.")
  }

  console.log(`\n=== Test summary: ${passed} passed, ${failed} failed ===`)
  await db.$disconnect()
  process.exit(failed === 0 ? 0 : 1)
}

run().catch((err) => {
  console.error("Test runner crashed:", err)
  process.exit(1)
})
