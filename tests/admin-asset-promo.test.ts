import { db } from "../src/lib/db"
import { listPromos, getPromoDetail, approvePromo, rejectPromo, complianceApprove, markTrusted, revokeTrust, suspendTenant, reinstateTenant, promoAnalytics } from "../src/lib/admin/asset-promo-admin-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin ASSET Promo Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-promo-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Promo Admin", role: "admin" } })
  const superAdmin = await db.adminUser.create({ data: { email: `test-promo-super-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Super", role: "super_admin" } })
  const tenant = await db.tenant.create({ data: { name: "Promo Test Tenant", businessType: "coaching", planTier: "growth", status: "active" } })
  const promo = await db.assetPromotion.create({ data: { tenantId: tenant.id, title: "Test promo for medicine sale", body: "Get 20% off on all medicine", audienceType: "all", ctaUrl: "https://test.com", status: "pending_review", reviewStatus: "pending_human" } })
  const ctx = { adminUser: { ...adminUser, role: "admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }
  const superCtx = { adminUser: { ...superAdmin, role: "super_admin" }, adminUserId: superAdmin.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listPromos
    console.log("1. listPromos...")
    {
      const result = await listPromos({ status: "pending_review" }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 pending promo")
      const promoRow = result.rows.find(r => r.id === promo.id)
      assert(!!promoRow, "Includes test promo")
      assert(promoRow?.category === "medical", "Auto-classified as medical (keyword 'medicine')")
    }
    console.log()

    // 2. getPromoDetail
    console.log("2. getPromoDetail...")
    {
      const detail = await getPromoDetail(promo.id)
      assert(!!detail, "Promo found")
      assert(detail.category === "medical", "Category is medical")
      assert(!!detail.tenant, "Tenant info present")
    }
    console.log()

    // 3. approvePromo
    console.log("3. approvePromo...")
    {
      await approvePromo(ctx, promo.id, "Looks good")
      const approved = await db.assetPromotion.findUnique({ where: { id: promo.id } })
      assert(approved?.status === "approved", "Status is approved")
      assert(approved?.reviewStatus === "approved", "Review status is approved")
    }
    console.log()

    // 4. rejectPromo (create another promo)
    console.log("4. rejectPromo...")
    {
      const promo2 = await db.assetPromotion.create({ data: { tenantId: tenant.id, title: "Bad promo", body: "This is spam", audienceType: "all", ctaUrl: "https://spam.com", status: "pending_review", reviewStatus: "pending_human" } })
      await rejectPromo(ctx, promo2.id, "Spam content")
      const rejected = await db.assetPromotion.findUnique({ where: { id: promo2.id } })
      assert(rejected?.status === "rejected", "Status is rejected")
      await db.assetPromotion.delete({ where: { id: promo2.id } })
    }
    console.log()

    // 5. markTrusted + revokeTrust
    console.log("5. markTrusted + revokeTrust...")
    {
      await markTrusted(superCtx, tenant.id)
      const trusted = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(trusted?.assetPromoTrusted === true, "Tenant marked trusted")
      await revokeTrust(superCtx, tenant.id)
      const untrusted = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(untrusted?.assetPromoTrusted === false, "Trust revoked")
    }
    console.log()

    // 6. suspendTenant + reinstateTenant
    console.log("6. suspendTenant + reinstateTenant...")
    {
      await suspendTenant(superCtx, tenant.id, "Too many complaints")
      const suspended = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(suspended?.assetPromoSuspended === true, "Tenant suspended from ASSET")
      await reinstateTenant(superCtx, tenant.id)
      const reinstated = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(reinstated?.assetPromoSuspended === false, "Tenant reinstated")
    }
    console.log()

    // 7. promoAnalytics
    console.log("7. promoAnalytics...")
    {
      const analytics = await promoAnalytics({ fromDate: new Date(Date.now() - 86400000), toDate: new Date() })
      assert(typeof analytics.totalPromos === "number", "Total promos is number")
      assert(typeof analytics.avgReach === "number", "Avg reach is number")
    }
    console.log()

  } finally {
    await db.assetPromotion.deleteMany({ where: { tenantId: tenant.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: { in: [adminUser.id, superAdmin.id] } } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: { in: [adminUser.id, superAdmin.id] } } })
  }
  console.log(`\n=== Admin ASSET Promo: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
