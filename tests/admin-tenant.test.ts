import { db } from "../src/lib/db"
import {
  listTenants, getTenant, suspendTenant, reactivateTenant, cancelTenant,
  deleteTenant, getTenantHealth, impersonateTenant, endImpersonation,
  getTenantFeatureFlags, createTenantFeatureFlagOverride, updateTenantAiBudget,
} from "../src/lib/admin/tenant-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"
import { hashPassword } from "../src/lib/auth"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Tenant Tests ===\n")

  // Setup: create admin + tenant
  const adminUser = await db.adminUser.create({
    data: { email: `test-tenant-admin-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test", role: "super_admin" },
  })
  const tenant = await db.tenant.create({
    data: { name: "Test Tenant", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true },
  })
  const owner = await db.user.create({
    data: { tenantId: tenant.id, email: `owner-${Date.now()}@test.com`, hashedPassword: hashPassword("test1234"), name: "Owner", role: "owner" },
  })

  try {
    // 1. listTenants
    console.log("1. listTenants...")
    {
      const result = await listTenants({}, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 tenant")
      assert(result.rows.some(r => r.id === tenant.id), "Includes the test tenant")
      // Filter by businessType
      const filtered = await listTenants({ businessType: "restaurant" }, { limit: 10, offset: 0 })
      assert(!filtered.rows.some(r => r.id === tenant.id), "Filter excludes coaching tenant")
    }
    console.log()

    // 2. getTenant
    console.log("2. getTenant...")
    {
      const detail = await getTenant(tenant.id)
      assert(detail.name === "Test Tenant", "Name correct")
      assert(detail.businessType === "coaching", "Business type correct")
      assert(detail.teamMembers.length === 1, "Has 1 team member")
    }
    console.log()

    // 3. suspendTenant + reactivateTenant
    console.log("3. suspendTenant + reactivateTenant...")
    {
      await suspendTenant(adminUser.id, tenant.id, "Testing suspension", "127.0.0.1", "test-agent")
      const suspended = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(suspended?.status === "suspended", "Tenant suspended")
      const auditLogs = await db.adminAuditLog.findMany({ where: { actionType: "tenant_suspend", targetId: tenant.id } })
      assert(auditLogs.length >= 1, "Audit log created for suspend")

      try { await suspendTenant(adminUser.id, tenant.id, "Already suspended", "127.0.0.1"); assert(false, "Should throw on double suspend") }
      catch (e: any) { assert(e.message.includes("already suspended"), "Throws 'already suspended'") }

      await reactivateTenant(adminUser.id, tenant.id, "Testing reactivation", "127.0.0.1")
      const reactivated = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(reactivated?.status === "active", "Tenant reactivated")
    }
    console.log()

    // 4. cancelTenant
    console.log("4. cancelTenant...")
    {
      await cancelTenant(adminUser.id, tenant.id, "Testing cancellation", 30, "127.0.0.1")
      const cancelled = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(cancelled?.status === "cancelled", "Tenant cancelled")
      await db.tenant.update({ where: { id: tenant.id }, data: { status: "active" } }) // reset for next test
    }
    console.log()

    // 5. impersonateTenant + endImpersonation
    console.log("5. impersonateTenant + endImpersonation...")
    {
      try { await impersonateTenant(adminUser.id, tenant.id, "short", 30, false); assert(false, "Short reason should throw") }
      catch (e: any) { assert(e.message.includes("20 characters"), "Throws for short reason") }

      const result = await impersonateTenant(adminUser.id, tenant.id, "Testing impersonation feature for admin panel", 30, false, "127.0.0.1")
      assert(!!result.jwt, "JWT generated")
      assert(!!result.sessionId, "Session ID returned")
      assert(result.expiresAt > new Date(), "Expiry is in the future")

      const session = await db.impersonationSession.findUnique({ where: { id: result.sessionId } })
      assert(session?.isActive === true, "Session is active")
      assert(session?.writeMode === false, "Write mode is false (read-only)")

      await endImpersonation(result.sessionId, adminUser.id, "127.0.0.1")
      const ended = await db.impersonationSession.findUnique({ where: { id: result.sessionId } })
      assert(ended?.isActive === false, "Session ended")
      assert(!!ended?.terminatedAt, "Terminated at set")
    }
    console.log()

    // 6. deleteTenant
    console.log("6. deleteTenant...")
    {
      try { await deleteTenant(adminUser.id, tenant.id, "Testing deletion", "127.0.0.1"); assert(false, "Should throw without prior export") }
      catch (e: any) { assert(e.message.includes("Data export must be completed"), "Throws without prior export") }

      // Create a completed export request first
      await db.dataExportRequest.create({ data: { tenantId: tenant.id, status: "ready", downloadUrl: "http://example.com", expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), requestedBy: adminUser.id } })
      await deleteTenant(adminUser.id, tenant.id, "Testing deletion with prior export", "127.0.0.1")
      const deleted = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(deleted?.status === "pending_deletion", "Status is pending_deletion")
      const deletionReq = await db.dataDeletionRequest.findFirst({ where: { tenantId: tenant.id } })
      assert(deletionReq?.status === "in_grace", "Deletion request in grace")
      assert(!!deletionReq?.graceEndsAt, "Grace end date set")
      await db.tenant.update({ where: { id: tenant.id }, data: { status: "active" } }) // reset
    }
    console.log()

    // 7. Feature flag override
    console.log("7. Feature flag override...")
    {
      const override = await createTenantFeatureFlagOverride(adminUser.id, tenant.id, "test_flag", true, "Testing override", "127.0.0.1")
      assert(override.enabled === true, "Override created with enabled=true")
      const flags = await getTenantFeatureFlags(tenant.id)
      assert(flags.length >= 1, "Flag listed")
    }
    console.log()

    // 8. AI budget update
    console.log("8. AI budget update...")
    {
      await updateTenantAiBudget(adminUser.id, tenant.id, 1000, 500, "warn", "127.0.0.1")
      const budget = await db.copilotTenantBudget.findUnique({ where: { tenantId: tenant.id } })
      assert(!!budget, "Budget created")
      assert(budget.monthlyTokenCap > 0, "Monthly token cap set")
    }
    console.log()

  } finally {
    // Cleanup
    await db.impersonationSession.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.featureFlagOverride.deleteMany({ where: { tenantId: tenant.id } })
    await db.dataExportRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.dataDeletionRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.copilotTenantBudget.deleteMany({ where: { tenantId: tenant.id } }).catch(() => {})
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Tenant: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
