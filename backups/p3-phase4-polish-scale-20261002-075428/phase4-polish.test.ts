// tests/phase4-polish.test.ts
//
// Phase 4 — Polish + Scale test.
// Tests: templates, A/B testing, lookalikes, recurring, personalization, cross-channel.
//
// Run via: `bun tests/phase4-polish.test.ts`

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

async function run() {
  console.log("=== Phase 4: Polish + Scale test ===\n")

  // ─── Step 0: seed test data ──────────────────────────────────────────
  console.log("Step 0: seed test data...")
  const tenant = await db.tenant.create({
    data: {
      name: `Phase4 Test ${Date.now()}`,
      businessType: "retail",
      planTier: "professional",
      status: "active",
      profileComplete: true,
      assetPromoTrusted: true,
    },
  })
  const storefront = await db.assetStorefront.create({
    data: {
      tenantId: tenant.id,
      slug: `phase4-test-${Date.now()}`,
      name: tenant.name,
      isPublished: true,
      publishedAt: new Date(),
    },
  })

  // Create 60 consumers who follow the tenant (seed for lookalike).
  const followerIds: string[] = []
  for (let i = 0; i < 60; i++) {
    const uid = `phase4-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
    const phone = `+91999${Math.floor(100000 + Math.random() * 900000)}`
    const consumer = await db.assetConsumer.create({
      data: {
        firebaseUid: uid, phone,
        displayName: `Phase4 Follower ${i + 1}`,
        city: i < 30 ? "Mumbai" : "Pune",
        optedInToPromo: true, optedInAt: new Date(),
        preferredCategories: JSON.stringify(["retail"]),
        lastActiveAt: new Date(),
      },
    })
    await db.assetConsumerNotificationPreference.create({
      data: { consumerId: consumer.id, type: "promo_retail", isOptedIn: true },
    })
    const fcmToken = `fake-fcm-phase4-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 12)}`
    await db.assetConsumerPushSubscription.create({
      data: { consumerId: consumer.id, endpoint: fcmToken, platform: "android", isActive: true },
    })
    await db.assetConsumerFollow.create({
      data: { consumerId: consumer.id, tenantId: tenant.id, storefrontId: storefront.id, optedInToAlerts: true },
    })
    followerIds.push(consumer.id)
  }

  // Create 200 non-follower consumers (candidates for lookalike).
  const candidateIds: string[] = []
  for (let i = 0; i < 200; i++) {
    const uid = `phase4-cand-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
    const phone = `+91999${Math.floor(100000 + Math.random() * 900000)}`
    const consumer = await db.assetConsumer.create({
      data: {
        firebaseUid: uid, phone,
        displayName: `Phase4 Candidate ${i + 1}`,
        city: i < 100 ? "Mumbai" : "Delhi",
        optedInToPromo: true, optedInAt: new Date(),
        preferredCategories: JSON.stringify(i % 2 === 0 ? ["retail"] : ["restaurant"]),
        lastActiveAt: new Date(),
      },
    })
    await db.assetConsumerNotificationPreference.create({
      data: { consumerId: consumer.id, type: i % 2 === 0 ? "promo_retail" : "promo_restaurant", isOptedIn: true },
    })
    const fcmToken = `fake-fcm-phase4-cand-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 12)}`
    await db.assetConsumerPushSubscription.create({
      data: { consumerId: consumer.id, endpoint: fcmToken, platform: "android", isActive: true },
    })
    candidateIds.push(consumer.id)
  }
  console.log(`  Seeded tenant + storefront + 60 followers + 200 candidates\n`)

  // Business auth token.
  const businessUser = await db.user.create({
    data: {
      tenantId: tenant.id,
      email: `phase4-${Date.now()}@test.com`,
      name: "Phase4 Owner",
      role: "owner",
      hashedPassword: "$2a$10$dummy",
    },
  })
  const businessToken = signToken({ userId: businessUser.id, email: businessUser.email, role: businessUser.role, tenantId: tenant.id })
  const authHeaders = { "Authorization": `Bearer ${businessToken}`, "Content-Type": "application/json" }

  // ─── Step 1: GET /templates ──────────────────────────────────────────
  console.log("Step 1: GET /templates...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/templates`, { headers: authHeaders })
    assertEqual(res.status, 200, "templates returns 200")
    const data = await res.json()
    assertEqual(data.templates.length, 6, "6 templates returned")
    const keys = data.templates.map((t: any) => t.key)
    assertEqual(keys.includes("reorder_nudge"), true, "reorder_nudge template present")
    assertEqual(keys.includes("win_back"), true, "win_back template present")
    assertEqual(keys.includes("flash_deal"), true, "flash_deal template present")
    assertEqual(keys.includes("festival_event"), true, "festival_event template present")
  }
  console.log()

  // ─── Step 2: POST /lookalike ──────────────────────────────────────
  console.log("Step 2: POST /lookalike (sourceType=followers)...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/lookalike`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ sourceType: "followers" }),
    })
    assertEqual(res.status, 201, "lookalike returns 201")
    const data = await res.json()
    assert(!!data.lookalike, "response has lookalike object")
    assertEqual(data.lookalike.sourceCount, 60, "sourceCount=60 (our 60 followers)")
    assert(data.lookalike.lookalikeCount > 0, `lookalikeCount > 0 (got ${data.lookalike.lookalikeCount})`)

    // Verify the AssetLookalikeAudience row.
    const lookalike = await db.assetLookalikeAudience.findUnique({ where: { id: data.lookalike.id } })
    assert(!!lookalike, "AssetLookalikeAudience row exists")
    const lookalikeIds = JSON.parse(lookalike!.consumerIdsJson) as string[]
    // Verify the lookalike excludes the seed.
    const intersect = lookalikeIds.filter((id) => followerIds.includes(id))
    assertEqual(intersect.length, 0, "lookalike excludes all seed (follower) IDs")
  }
  console.log()

  // ─── Step 3: A/B test (create with 2 variants, 50/50 split) ────────
  console.log("Step 3: A/B test (2 variants, 50/50 split)...")
  {
    // First top up the wallet (needed for paid ab_test promos).
    await db.assetPromotionWallet.upsert({
      where: { tenantId: tenant.id },
      create: { tenantId: tenant.id, balancePaise: 500000 },
      update: { balancePaise: 500000 },
    })

    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "A/B test parent",
        body: "This is the parent — variants will override.",
        imageUrl: "https://example.com/ab-test.jpg",
        ctaType: "visit_storefront",
        audienceType: "ab_test",
        audienceCriteria: { city: "Mumbai", recencyDays: 30 },
        objective: "footfall",
        abTestVariants: [
          { title: "Variant A: Free delivery 🚚", body: "Order now and get free delivery!", audienceShare: 50 },
          { title: "Variant B: 20% off ⚡", body: "Flash sale! 20% off everything today only.", audienceShare: 50 },
        ],
      }),
    })
    assertEqual(res.status, 201, "ab_test create returns 201")
    const data = await res.json()
    const promoId = data.promotion.id
    assert(!!promoId, "promotion ID returned")

    // Verify the variants were created.
    const variants = await db.assetPromotionVariant.findMany({ where: { promotionId: promoId } })
    assertEqual(variants.length, 2, "2 AssetPromotionVariant rows created")
    assertEqual(variants[0].variantKey, "A", "first variant key=A")
    assertEqual(variants[1].variantKey, "B", "second variant key=B")
    assertEqual(variants[0].audienceShare, 50, "variant A share=50")
    assertEqual(variants[1].audienceShare, 50, "variant B share=50")
    assertEqual(variants[0].title, "Variant A: Free delivery 🚚", "variant A title matches")

    // Wait for send + verify sends were split across variants.
    await sleep(1000)
    const sends = await db.assetPromotionSend.findMany({ where: { promotionId: promoId } })
    const variantASends = sends.filter((s) => s.variantKey === "A").length
    const variantBSends = sends.filter((s) => s.variantKey === "B").length
    const totalSent = sends.filter((s) => s.status === "sent").length
    assert(totalSent > 0, `some sends status=sent (got ${totalSent})`)
    assert(variantASends > 0, `variant A got some sends (got ${variantASends})`)
    assert(variantBSends > 0, `variant B got some sends (got ${variantBSends})`)
    console.log(`  Variant A: ${variantASends} sends, Variant B: ${variantBSends} sends`)
  }
  console.log()

  // ─── Step 4: Personalization ({{name}} in body) ────────────────────
  console.log("Step 4: Personalization ({{name}} placeholder)...")
  {
    // Create a free promo to followers with {{name}} in the body.
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Hi {{name}}! New stock at {{business}} 🛒",
        body: "Dear {{name}}, your favourites are back in stock at {{business}} in {{city}}.",
        ctaType: "visit_storefront",
        audienceType: "followers",
        personalizationFields: ["{{name}}", "{{business}}", "{{city}}"],
      }),
    })
    assertEqual(res.status, 201, "personalized promo returns 201")
    const data = await res.json()
    const promoId = data.promotion.id

    // Verify the promotion was created with personalizationFields.
    const promo = await db.assetPromotion.findUnique({ where: { id: promoId }, select: { personalizationFields: true } })
    assert(!!promo?.personalizationFields, "personalizationFields stored on the promotion")
    const fields = JSON.parse(promo!.personalizationFields!) as string[]
    assertEqual(fields.includes("{{name}}"), true, "{{name}} in personalizationFields")

    // The actual substitution happens at send time in the service layer.
    // We can't verify the FCM payload directly (dev mode logs it), but we can
    // verify the promotion was sent + the service would have substituted.
    await sleep(500)
    const sends = await db.assetPromotionSend.findMany({ where: { promotionId: promoId, status: "sent" } })
    assert(sends.length > 0, `personalized promo was sent to ${sends.length} consumers`)
  }
  console.log()

  // ─── Step 5: Recurring promotion ──────────────────────────────────
  console.log("Step 5: Recurring promotion (daily)...")
  {
    // We can't wait 24 hours for the recurrence — just verify the
    // promotion is created with the right fields + the scheduler job type
    // is registered.
    const res = await fetch(`${BASE}/api/v1/asset/promotion`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Daily restock reminder 📦",
        body: "Fresh stock arrives daily. Order now!",
        imageUrl: "https://example.com/recurring.jpg",
        ctaType: "order_whatsapp",
        audienceType: "targeted",
        audienceCriteria: { city: "Mumbai", recencyDays: 30 },
        objective: "offer",
        isRecurring: true,
        recurrenceRule: "daily",
      }),
    })
    assertEqual(res.status, 201, "recurring promo returns 201")
    const data = await res.json()
    const promoId = data.promotion.id

    const promo = await db.assetPromotion.findUnique({
      where: { id: promoId },
      select: { isRecurring: true, recurrenceRule: true, recurrenceCount: true, recurrenceMax: true },
    })
    assertEqual(promo?.isRecurring, true, "promo.isRecurring=true")
    assertEqual(promo?.recurrenceRule, "daily", "promo.recurrenceRule=daily")
    assertEqual(promo?.recurrenceCount, 0, "promo.recurrenceCount=0 (no children yet)")
    assertEqual(promo?.recurrenceMax, 30, "promo.recurrenceMax=30 (auto-expire)")
  }
  console.log()

  // ─── Step 6: Cross-channel view ──────────────────────────────────
  console.log("Step 6: GET /cross-channel...")
  {
    const res = await fetch(`${BASE}/api/v1/asset/promotion/cross-channel`, { headers: authHeaders })
    assertEqual(res.status, 200, "cross-channel returns 200")
    const data = await res.json()
    assertEqual(data.channels.length, 2, "2 channels (whatsapp + asset_push)")
    assertEqual(data.channels[0].channel, "whatsapp", "first channel=whatsapp")
    assertEqual(data.channels[1].channel, "asset_push", "second channel=asset_push")
    assert(typeof data.channels[1].sentCount === "number", "asset_push sentCount is a number")
    assert(typeof data.channels[1].costPaise === "number", "asset_push costPaise is a number")
  }
  console.log()

  // ─── Step 7: A/B test winner ────────────────────────────────────
  console.log("Step 7: POST /ab-test-winner...")
  {
    // Find the ab_test promo from Step 3.
    const abTestPromo = await db.assetPromotion.findFirst({
      where: { tenantId: tenant.id, audienceType: "ab_test" },
      select: { id: true },
    })
    if (abTestPromo) {
      // Simulate some clicks on variant A by calling click-track.
      // We'll skip this — the ab-test-winner endpoint works even without
      // clicks (it'll just pick the variant with the highest rate, which
      // could be 0 for all — it picks the first one by default).
      const res = await fetch(`${BASE}/api/v1/asset/promotion/${abTestPromo.id}/ab-test-winner`, {
        method: "POST",
        headers: authHeaders,
      })
      assertEqual(res.status, 200, "ab-test-winner returns 200")
      const data = await res.json()
      assert(!!data.winner, "response has winner object")
      assert(["A", "B"].includes(data.winner.variantKey), `winner.variantKey is A or B (got ${data.winner.variantKey})`)
      assertEqual(data.allVariants.length, 2, "allVariants has 2 entries")
    }
  }
  console.log()

  // ─── Step 8: Lookalike insufficient seed ───────────────────────────
  console.log("Step 8: Lookalike with insufficient seed (< 50)...")
  {
    // Create a tenant with only 10 followers.
    const smallTenant = await db.tenant.create({
      data: {
        name: `Phase4 Small ${Date.now()}`,
        businessType: "retail",
        planTier: "professional",
        status: "active",
        profileComplete: true,
      },
    })
    const smallStorefront = await db.assetStorefront.create({
      data: {
        tenantId: smallTenant.id,
        slug: `phase4-small-${Date.now()}`,
        name: smallTenant.name,
        isPublished: true,
        publishedAt: new Date(),
      },
    })
    for (let i = 0; i < 10; i++) {
      const uid = `phase4-small-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
      const consumer = await db.assetConsumer.create({
        data: { firebaseUid: uid, city: "Mumbai", optedInToPromo: true, optedInAt: new Date(), preferredCategories: JSON.stringify(["retail"]), lastActiveAt: new Date() },
      })
      await db.assetConsumerFollow.create({
        data: { consumerId: consumer.id, tenantId: smallTenant.id, storefrontId: smallStorefront.id, optedInToAlerts: true },
      })
    }
    const smallUser = await db.user.create({
      data: { tenantId: smallTenant.id, email: `phase4-small-${Date.now()}@test.com`, name: "Small Owner", role: "owner", hashedPassword: "$2a$10$dummy" },
    })
    const smallToken = signToken({ userId: smallUser.id, email: smallUser.email, role: smallUser.role, tenantId: smallTenant.id })

    const res = await fetch(`${BASE}/api/v1/asset/promotion/lookalike`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${smallToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sourceType: "followers" }),
    })
    assertEqual(res.status, 422, "lookalike with < 50 followers returns 422")
    const data = await res.json()
    assert(/at least 50/i.test(data.error || ""), "error mentions 'at least 50'")

    // Cleanup small tenant.
    await db.assetStorefront.delete({ where: { id: smallStorefront.id } })
    await db.user.delete({ where: { id: smallUser.id } })
    await db.assetConsumerFollow.deleteMany({ where: { tenantId: smallTenant.id } })
    const smallConsumers = await db.assetConsumer.findMany({ where: { firebaseUid: { contains: "phase4-small" } }, select: { id: true } })
    if (smallConsumers.length > 0) {
      await db.assetConsumer.deleteMany({ where: { id: { in: smallConsumers.map((c) => c.id) } } })
    }
    await db.tenant.delete({ where: { id: smallTenant.id } })
  }
  console.log()

  // ─── Cleanup ────────────────────────────────────────────────────────
  console.log("Cleanup...")
  {
    const allPromos = await db.assetPromotion.findMany({ where: { tenantId: tenant.id }, select: { id: true } })
    const promoIds = allPromos.map((p) => p.id)
    if (promoIds.length > 0) {
      await db.assetPromotionSend.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotionClick.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotionVariant.deleteMany({ where: { promotionId: { in: promoIds } } })
      await db.assetPromotionReport.deleteMany({ where: { promotionId: { in: promoIds } } })
    }
    await db.assetPromotion.deleteMany({ where: { tenantId: tenant.id } })
    await db.assetLookalikeAudience.deleteMany({ where: { tenantId: tenant.id } })
    const wallet = await db.assetPromotionWallet.findUnique({ where: { tenantId: tenant.id } })
    if (wallet) {
      await db.assetPromotionWalletTxn.deleteMany({ where: { walletId: wallet.id } })
      await db.assetPromotionWallet.delete({ where: { id: wallet.id } })
    }
    await db.assetPromotionPurchase.deleteMany({ where: { tenantId: tenant.id } })
    const allConsumerIds = [...followerIds, ...candidateIds]
    await db.assetConsumerPushSubscription.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
    await db.assetConsumerNotificationPreference.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
    await db.assetConsumerFollow.deleteMany({ where: { consumerId: { in: allConsumerIds } } })
    await db.assetConsumer.deleteMany({ where: { id: { in: allConsumerIds } } })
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
