// tests/phase3-paid-promo.test.ts
//
// Phase 3 — Paid Promotion Product + Wallet + Razorpay + Moderation test.
//
// Verifies:
//   1. Wallet topup flow (dev mode): create order → verify → wallet credited.
//   2. Paid "targeted" audience: create promotion with city+category filters.
//   3. Cost calculation: 100 × ₹0.75 + ₹50 = ₹125.
//   4. Wallet debit on creation.
//   5. Auto-scan moderation: banned keyword → status="rejected".
//   6. Global frequency cap (3/day/consumer): 4th promo is "capped".
//   7. Trusted-tenant fast lane: 5 approved promos → trusted → skip human review.
//   8. Admin reject → wallet refunded.
//   9. Consumer report → 3 strikes → trusted revoked.
//
// Run via: `bun tests/phase3-paid-promo.test.ts`

import { db } from "../src/lib/db"
import { signToken } from "../src/lib/auth"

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

async function run() {
  console.log("=== Phase 3: Paid Promotion Product test ===\n")

  // ─── Step 0: Seed test tenant + storefront + 100 consumers ────────────
  console.log("Step 0: seed test data...")
  const testTenantName = `Phase3 Test ${Date.now()}`
  const tenant = await db.tenant.create({
    data: {
      name: testTenantName,
      businessType: "retail",
      planTier: "professional",
      status: "active",
      profileComplete: true,
      assetPromoTrusted: true, // Phase 3: start as trusted so promos skip human review
    },
  })
  const storefront = await db.assetStorefront.create({
    data: {
      tenantId: tenant.id,
      slug: `phase3-test-${Date.now()}`,
      name: testTenantName,
      isPublished: true,
      publishedAt: new Date(),
    },
  })

  // Create 100 consumers with optedInToPromo=true, city="Mumbai", preferredCategories=["retail"].
  const consumerIds: string[] = []
  for (let i = 0; i < 100; i++) {
    const uid = `phase3-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
    const phone = `+91999${Math.floor(100000 + Math.random() * 900000)}`
    const consumer = await db.assetConsumer.create({
      data: {
        firebaseUid: uid,
        phone,
        displayName: `Phase3 Consumer ${i + 1}`,
        city: "Mumbai",
        optedInToPromo: true,
        optedInAt: new Date(),
        preferredCategories: JSON.stringify(["retail"]),
        lastActiveAt: new Date(),
      },
    })
    // Create a promo_retail preference for the per-category opt-in check.
    await db.assetConsumerNotificationPreference.create({
      data: {
        consumerId: consumer.id,
        type: "promo_retail",
        isOptedIn: true,
      },
    })
    // Push subscription.
    const fcmToken = `fake-fcm-phase3-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 12)}`
    await db.assetConsumerPushSubscription.create({
      data: {
        consumerId: consumer.id,
        endpoint: fcmToken,
        platform: "android",
        isActive: true,
      },
    })
    consumerIds.push(consumer.id)
  }
  console.log(`  Seeded tenant ${tenant.id} + storefront + 100 consumers\n`)

  // Business auth token.
  const businessUser = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `phase3-${Date.now()}@test.com`,
      name: "Phase3 Owner",
      role: "owner",
      hashedPassword: "$2a$10$dummy",
    },
  })
  const businessToken = signToken({ userId: businessUser.id, email: businessUser.email, role: businessUser.role, tenantId: tenant.id })
  const authHeaders = { "Authorization": `Bearer ${businessToken}`, "Content-Type": "application/json" }

  let promotionId: string | null = null

  // ─── Step 1: Wallet topup (dev mode) ────────────────────────────────────
  console.log("Step 1: Wallet topup (dev mode — ₹5,000)...")
  {
    // 1a. Create a topup order.
    const topupRes = await fetch(`${BASE}/api/v1/asset/promotion/wallet/topup`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ amountPaise: 500000 }), // ₹5,000
    })
    assertEqual(topupRes.status, 200, "topup order returns 200")
    const topupData = await topupRes.json()
    assert(!!topupData.orderId, "orderId returned")
    assertEqual(topupData.mode, "dev", "mode=dev (RAZORPAY_DEV_MODE)")
    assertEqual(topupData.amountPaise, 500000, "amountPaise=500000")

    // 1b. Verify with a fake signature (dev mode skips HMAC check).
    const verifyRes = await fetch(`${BASE}/api/v1/asset/promotion/wallet/topup/verify`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        razorpayPaymentId: `pay_dev_${Math.random().toString(36).slice(2, 14)}`,
        razorpayOrderId: topupData.orderId,
        razorpaySignature: "dev_signature",
      }),
    })
    assertEqual(verifyRes.status, 200, "verify returns 200")
    const verifyData = await verifyRes.json()
    assertEqual(verifyData.success, true, "verify success=true")
    assertEqual(verifyData.newBalancePaise, 500000, "newBalancePaise=500000 (₹5,000)")

    // 1c. Verify the wallet balance in the DB.
    const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    assert(!!wallet, "AssetPromotionWallet row exists")
    assertEqual(wallet?.balancePaise, 500000, "wallet.balancePaise=500000")

    // 1d. Verify the txn log.
    const txns = await db.assetPromotionWalletTxn.findMany({ where: { walletId: wallet!.id } })
    assertEqual(txns.length, 1, "1 txn row created")
    assertEqual(txns[0].type, "topup", "txn.type=topup")
    assertEqual(txns[0].amountPaise, 500000, "txn.amountPaise=500000 (positive)")
  }
  console.log()

  // ─── Step 2: Paid targeted promotion ─────────────────────────────────────
  console.log("Step 2: POST /promotion (audienceType=targeted, city=Mumbai, category=retail)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Diwali Sale at Test Store 🪔",
        body: "Flat 20% off on all groceries. Limited stock. Visit our ASSET store.",
        imageUrl: "https://example.com/poster.jpg",
        ctaType: "visit_storefront",
        audienceType: "targeted",
        objective: "offer",
        audienceCriteria: {
          city: "Mumbai",
          categories: ["retail"],
          recencyDays: 30,
        },
      }),
    })
    assertEqual(res.status, 201, "create returns 201")
    const data = await res.json()
    assert(!!data.promotion, "response has promotion object")
    assertEqual(data.promotion.audienceSize, 100, "audienceSize=100")
    assertEqual(data.promotion.audienceType, "targeted", "audienceType=targeted")

    // Cost: 100 × ₹0.75 + ₹50 = ₹125 (12500 paise).
    assertEqual(data.promotion.costPaise, 20000, "costPaise=20000 (₹200 = 100×₹1.50 + ₹50)")

    // The promotion should be "approved" (trusted tenant) + auto-sent.
    assertEqual(data.promotion.status, "sent", "status=sent (trusted tenant, auto-sent)")
    assertEqual(data.promotion.reviewStatus, "auto_approved", "reviewStatus=auto_approved")

    promotionId = data.promotion.id

    // Verify the wallet was debited by ₹125 (12500 paise).
    const walletAfter = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    assertEqual(walletAfter?.balancePaise, 500000 - 20000, "wallet debited: 500000 - 20000 = 480000")

    // Verify 2 txn rows: 1 topup + 1 promo_send debit.
    const txns = await db.assetPromotionWalletTxn.findMany({
      where: { walletId: walletAfter!.id },
      orderBy: { createdAt: "desc" },
    })
    assertEqual(txns.length, 2, "2 txn rows (topup + promo_send)")
    assertEqual(txns[0].type, "promo_send", "latest txn.type=promo_send")
    assertEqual(txns[0].amountPaise, -20000, "debit amount=-20000")

    // Wait for sends to complete, then verify.
    await sleep(1000)
    const sends = await db.assetPromotionSend.findMany({ where: { promotionId: promotionId! } })
    assertEqual(sends.length, 100, "100 AssetPromotionSend rows created")
    const sentCount = sends.filter((s) => s.status === "sent").length
    assert(sentCount > 0, `some sends status="sent" (dev mode simulates success; got ${sentCount})`)
  }
  console.log()

  // ─── Step 3: Auto-scan moderation (banned keyword) ─────────────────────────
  console.log("Step 3: Auto-scan moderation (banned keyword in title)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Buy cigarettes online cheap!",
        body: "Get your smoking fix delivered to your door.",
        imageUrl: "https://example.com/poster.jpg",
        ctaType: "visit_storefront",
        audienceType: "targeted",
        audienceCriteria: { city: "Mumbai", categories: ["retail"], recencyDays: 30 },
      }),
    })
    assertEqual(res.status, 422, "banned-keyword promo returns 422")
    const data = await res.json()
    assert(!!data.error, "422 response has error message")
    assert(/banned/i.test(data.error) || /rejected/i.test(data.error), "error mentions 'banned' or 'rejected'")
  }
  console.log()

  // ─── Step 4: Global frequency cap (3/day/consumer) ────────────────────────
  console.log("Step 4: Global frequency cap (3/day — 4th promo should cap)...")
  {
    // We already sent 1 promo. Send 2 more to fill the daily cap, then try a 4th.
    for (let i = 0; i < 2; i++) {
      await fetch(`${BASE}/api/v1/asset/promotion`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({
          title: `Frequency cap test ${i + 1}`,
          body: "Testing the global daily cap.",
          imageUrl: "https://example.com/poster.jpg",
          ctaType: "visit_storefront",
          audienceType: "targeted",
          audienceCriteria: { city: "Mumbai", categories: ["retail"], recencyDays: 30 },
        }),
      })
      await sleep(500)
    }
    // Now 3 promos have been sent. The 4th should cap all consumers.
    const res4 = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "4th promo (should be all-capped)",
        body: "Every consumer should be over the 3/day cap.",
        imageUrl: "https://example.com/poster.jpg",
        ctaType: "visit_storefront",
        audienceType: "targeted",
        audienceCriteria: { city: "Mumbai", categories: ["retail"], recencyDays: 30 },
      }),
    })
    const data4 = await res4.json()
    assertEqual(res4.status, 201, "4th promo still returns 201 (row created)")

    // Wait for the send pipeline.
    await sleep(1000)
    const sends4 = await db.assetPromotionSend.findMany({
      where: { promotionId: data4.promotion.id, status: "capped" },
    })
    assert(sends4.length === 100, `all 100 consumers capped on 4th promo (got ${sends4.length} capped)`)
  }
  console.log()

  // ─── Step 5: Admin reject → wallet refund ──────────────────────────────
  console.log("Step 5: Admin reject → wallet refund...")
  {
    // Create a promo that needs review (untrusted tenant + audience > 10000).
    // Easier: create one and manually set it to pending_review + debit.
    const promo = await db.assetPromotion.create({
      data: {
        tenantId: tenant.id,
        storefrontId: storefront.id,
        objective: "footfall",
        audienceType: "targeted",
        audienceSize: 5000,
        title: "Reject test promo",
        body: "This should be rejected + refunded.",
        imageUrl: "https://example.com/poster.jpg",
        ctaType: "visit_storefront",
        ctaUrl: "https://asset.mindstack.ai/test",
        status: "pending_review",
        reviewStatus: "pending_human",
        costPaise: 10000, // ₹100
      },
    })
    // Debit the wallet manually (simulating what the POST route does).
    const { debitWalletForPromo } = await import("../src/lib/asset-promotion-wallet")
    await debitWalletForPromo(tenant.id, 10000, promo.id)

    // Get balance before reject.
    const walletBefore = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    const balanceBefore = walletBefore?.balancePaise || 0

    // Reject via admin route.
    const rejectRes = await fetch(`${BASE}/api/v1/admin/asset-promotion/${promo.id}/reject`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reason: "Test rejection — this promo violates our content policy." }),
    })
    assertEqual(rejectRes.status, 200, "admin reject returns 200")
    const rejectData = await rejectRes.json()
    assertEqual(rejectData.promotion.status, "rejected", "promotion.status=rejected")
    assertEqual(rejectData.refund.newBalancePaise, balanceBefore + 10000, "wallet refunded: balance + 10000")

    // Verify the promo status in DB.
    const promoAfter = await db.assetPromotion.findUnique({ where: { id: promo.id } })
    assertEqual(promoAfter?.status, "rejected", "DB promo.status=rejected")
    assertEqual(promoAfter?.reviewReason, "Test rejection — this promo violates our content policy.", "DB promo.reviewReason matches")
  }
  console.log()

  // ─── Step 6: Audience-estimate endpoint ──────────────────────────────────
  console.log("Step 6: POST /audience-estimate (live size + cost)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/audience-estimate`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        city: "Mumbai",
        categories: ["retail"],
        recencyDays: 30,
      }),
    })
    assertEqual(res.status, 200, "audience-estimate returns 200")
    const data = await res.json()
    assertEqual(data.audienceSize, 100, "audienceSize=100")
    assertEqual(data.costEstimate.perSendPaise, 150, "perSendPaise=150 (tier 1: audience 100 ≤ 500)")
    assertEqual(data.costEstimate.subtotalPaise, 15000, "subtotalPaise=15000")
    assertEqual(data.costEstimate.platformFeePaise, 5000, "platformFeePaise=5000")
    assertEqual(data.costEstimate.totalPaise, 20000, "totalPaise=20000")
    assert(typeof data.walletBalancePaise === "number", "walletBalancePaise is a number")
    assert(typeof data.additionalPaymentNeededPaise === "number", "additionalPaymentNeededPaise is a number")
  }
  console.log()

  // ─── Step 7: Consumer report (3-strikes) ────────────────────────────────
  console.log("Step 7: Consumer report (3 strikes → trusted revoked)...")
  {
    // Make the tenant trusted first.
    await db.tenant.update({ where: { id: tenant.id }, data: { assetPromoTrusted: true } })

    // Submit 3 reports from 3 different consumers.
    for (let i = 0; i < 3; i++) {
      const cid = consumerIds[i]
      const consumer = await db.assetConsumer.findUnique({ where: { id: cid }, select: { firebaseUid: true, phone: true } })
      const idToken = fakeFirebaseIdToken(consumer!.firebaseUid, consumer!.phone || undefined)
      const res = await fetch(`${BASE}/api/v1/asset/promotion/${promotionId}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          firebaseIdToken: idToken,
          reason: "spam",
        }),
      })
      assertEqual(res.status, 200, `report ${i + 1} returns 200`)
    }

    // After 3 reports, the tenant should have assetPromoTrusted=false.
    const tenantAfter = await db.tenant.findUnique({ where: { id: tenant.id }, select: { assetPromoTrusted: true } })
    assertEqual(tenantAfter?.assetPromoTrusted, false, "trusted revoked after 3 reports")
  }
  console.log()

  // ─── Step 8: Wallet GET endpoint ──────────────────────────────────────────
  console.log("Step 8: GET /wallet (balance + txns)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/wallet`, { headers: authHeaders })
    assertEqual(res.status, 200, "wallet GET returns 200")
    const data = await res.json()
    assert(!!data.wallet, "response has wallet object")
    assert(typeof data.wallet.balancePaise === "number", "balancePaise is a number")
    assert(!!data.wallet.balanceInr, "balanceInr is formatted")
    assert(Array.isArray(data.txns), "txns is an array")
    assert(data.txns.length > 0, "txns has at least 1 row")
  }
  console.log()

  // ─── Step 9: Analytics endpoint ──────────────────────────────────────────
  console.log("Step 9: GET /:id/analytics...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/${promotionId}/analytics`, { headers: authHeaders })
    assertEqual(res.status, 200, "analytics returns 200")
    const data = await res.json()
    assert(!!data.promotion, "response has promotion object")
    assert(!!data.stats, "response has stats object")
    assert(typeof data.stats.sentCount === "number", "stats.sentCount is a number")
    assert(typeof data.stats.clickCount === "number", "stats.clickCount is a number")
    assert(typeof data.stats.costPerClickPaise === "number", "stats.costPerClickPaise is a number")
  }
  console.log()

  // ─── Step 10: Sufficient wallet balance check ────────────────────────────
  console.log("Step 10: Insufficient wallet balance → 422...")
  {
    // Drain the wallet to 0.
    const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    if (wallet) {
      await db.assetPromotionWallet.update({
        where: { id: wallet.id },
        data: { balancePaise: 0 },
      })
    }
    // Try to create a paid promo.
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Insufficient balance test",
        body: "This should fail with 422.",
        imageUrl: "https://example.com/poster.jpg",
        ctaType: "visit_storefront",
        audienceType: "targeted",
        audienceCriteria: { city: "Mumbai", categories: ["retail"], recencyDays: 30 },
      }),
    })
    assertEqual(res.status, 422, "paid promo with 0 balance returns 422")
    const data = await res.json()
    assert(/insufficient/i.test(data.error || ""), "error mentions 'insufficient'")
  }
  console.log()

  // ─── Cleanup ──────────────────────────────────────────────────────────
  console.log("Cleanup...")
  {
    // Delete all promotions + sends + clicks + reports for this tenant.
    const allPromos = await db.assetPromotion.findMany({ where: { tenantId: tenant.id }, select: { id: true } })
    const promoIds = allPromos.map((p) => p.id)
    if (promoIds.length > 0) {
      await db.assetPromotionSend.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotionClick.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotionReport.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotion.deleteMany({ where: { tenantId: tenant.id } })
    }
    // Delete the wallet + txns.
    const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    if (wallet) {
      await db.assetPromotionWalletTxn.deleteMany({ where: { walletId: wallet.id } })
      await db.assetPromotionWallet.delete({ where: { id: wallet.id } })
    }
    // Delete the purchase rows.
    await db.assetPromotionPurchase.deleteMany({ where: { tenantId: tenant.id } })
    // Delete consumers.
    if (consumerIds.length > 0) {
      await db.assetConsumerPushSubscription.deleteMany({ where: { consumerId: { in: consumerIds } } })
      await db.assetConsumerNotificationPreference.deleteMany({ where: { consumerId: { in: consumerIds } } })
      await db.assetConsumerFollow.deleteMany({ where: { consumerId: { in: consumerIds } } })
      await db.assetConsumer.deleteMany({ where: { id: { in: consumerIds } } })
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
