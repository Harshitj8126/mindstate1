import { db } from "../src/lib/db"
import { listFlags, getFlagDetail, enablePerTenant, killSwitch, deleteFlag, getFlagAnalytics } from "../src/lib/admin/feature-flag-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Feature Flag Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-flag-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Flag Admin", role: "engineering" } })
  const tenant = await db.tenant.create({ data: { name: "Flag Test Tenant", businessType: "coaching" } })
  const flagSlug = `test-flag-${Date.now()}`
  await db.featureFlag.create({ data: { tenantId: tenant.id, flag: flagSlug, enabled: true } })
  const ctx = { adminUser: { ...adminUser, role: "engineering" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listFlags
    console.log("1. listFlags...")
    {
      const result = await listFlags({ search: flagSlug }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 flag")
      assert(result.rows.some(f => f.slug === flagSlug), "Includes test flag")
    }
    console.log()

    // 2. getFlagDetail
    console.log("2. getFlagDetail...")
    {
      const detail = await getFlagDetail(flagSlug)
      assert(!!detail, "Flag detail found")
      assert(detail.enabledCount >= 1, "At least 1 enabled tenant")
    }
    console.log()

    // 3. enablePerTenant (disable)
    console.log("3. enablePerTenant (disable)...")
    {
      await enablePerTenant(ctx, flagSlug, tenant.id, false, "Testing disable")
      const flag = await db.featureFlag.findUnique({ where: { tenantId_flag: { tenantId: tenant.id, flag: flagSlug } } })
      assert(flag?.enabled === false, "Flag disabled for tenant")
      await enablePerTenant(ctx, flagSlug, tenant.id, true, "Re-enabling")
    }
    console.log()

    // 4. killSwitch
    console.log("4. killSwitch...")
    {
      const result = await killSwitch(ctx, flagSlug)
      assert(result.affectedCount >= 1, "Affected ≥1 tenant")
      const flag = await db.featureFlag.findUnique({ where: { tenantId_flag: { tenantId: tenant.id, flag: flagSlug } } })
      assert(flag?.enabled === false, "Flag killed (disabled) for tenant")
    }
    console.log()

    // 5. getFlagAnalytics
    console.log("5. getFlagAnalytics...")
    {
      const analytics = await getFlagAnalytics(flagSlug)
      assert(typeof analytics.enabledCount === "number", "Enabled count is number")
      assert(typeof analytics.disabledCount === "number", "Disabled count is number")
      assert(typeof analytics.adoptionRate === "number", "Adoption rate is number")
    }
    console.log()

    // 6. deleteFlag
    console.log("6. deleteFlag...")
    {
      // Flag is disabled (from kill switch) so should be deletable
      await deleteFlag(ctx, flagSlug)
      const flags = await db.featureFlag.findMany({ where: { flag: flagSlug } })
      assert(flags.length === 0, "Flag deleted")
    }
    console.log()

  } finally {
    await db.featureFlag.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.featureFlagOverride.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`\n=== Admin Feature Flag: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
