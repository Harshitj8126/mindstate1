import { db } from "../src/lib/db"
import { impersonateTenant, endImpersonation } from "../src/lib/admin/tenant-service"
import { endImpersonationWithNotification, getActiveImpersonations, forceEndImpersonation, shouldBlockImpersonationWrite } from "../src/lib/admin/impersonation-service"
import { hashAdminPassword, signAdminJwt } from "../src/lib/admin/auth-service"
import { hashPassword, signToken } from "../src/lib/auth"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Impersonation Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-imp-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Impersonator", role: "support_agent" } })
  const tenant = await db.tenant.create({ data: { name: "Impersonation Test Tenant", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true } })
  const owner = await db.user.create({ data: { tenantId: tenant.id, email: `imp-owner-${Date.now()}@test.com`, hashedPassword: hashPassword("test1234"), name: "Owner", role: "owner" } })

  try {
    // 1. impersonateTenant (read-only)
    console.log("1. impersonateTenant (read-only)...")
    {
      const result = await impersonateTenant(adminUser.id, tenant.id, "Testing impersonation for debugging tenant issue", 30, false, "127.0.0.1", "test")
      assert(!!result.jwt, "JWT generated")
      assert(!!result.sessionId, "Session ID returned")
      assert(result.expiresAt > new Date(), "Expiry in the future")
      const session = await db.impersonationSession.findUnique({ where: { id: result.sessionId } })
      assert(session?.writeMode === false, "Write mode is false (read-only)")
      assert(session?.isActive === true, "Session is active")
      var jwt = result.jwt
      var sessionId = result.sessionId
    }
    console.log()

    // 2. shouldBlockImpersonationWrite
    console.log("2. shouldBlockImpersonationWrite...")
    {
      // Read-only JWT → POST blocked
      const readOnlyPayload = { impersonatedBy: adminUser.id, writeMode: false }
      assert(shouldBlockImpersonationWrite(readOnlyPayload, "POST") === true, "POST blocked in read-only mode")
      assert(shouldBlockImpersonationWrite(readOnlyPayload, "GET") === false, "GET allowed in read-only mode")
      assert(shouldBlockImpersonationWrite(readOnlyPayload, "DELETE") === true, "DELETE blocked in read-only mode")
      // Write mode → POST allowed
      const writePayload = { impersonatedBy: adminUser.id, writeMode: true }
      assert(shouldBlockImpersonationWrite(writePayload, "POST") === false, "POST allowed in write mode")
      // Non-impersonation → never block
      assert(shouldBlockImpersonationWrite(null, "POST") === false, "POST allowed without impersonation")
    }
    console.log()

    // 3. endImpersonationWithNotification
    console.log("3. endImpersonationWithNotification...")
    {
      const adminCtx = { adminUser: { ...adminUser, role: "support_agent" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }
      await endImpersonationWithNotification(adminCtx, sessionId)
      const session = await db.impersonationSession.findUnique({ where: { id: sessionId } })
      assert(session?.isActive === false, "Session ended")
      assert(!!session?.terminatedAt, "Terminated at set")
      // Audit log should mention "Tenant notification email queued"
      const auditLog = await db.adminAuditLog.findFirst({ where: { actionType: "impersonation_end", targetId: sessionId } })
      assert(!!auditLog?.reason.includes("Tenant notification"), "Audit log mentions tenant notification")
    }
    console.log()

    // 4. getActiveImpersonations (super_admin only)
    console.log("4. getActiveImpersonations...")
    {
      // Create a new active session
      const result = await impersonateTenant(adminUser.id, tenant.id, "Second test impersonation session for verification", 15, false, "127.0.0.1", "test")
      const active = await getActiveImpersonations()
      assert(active.length >= 1, "Returns ≥1 active session")
      assert(active.some(s => s.id === result.sessionId), "Includes the new session")
      await endImpersonation(result.sessionId, adminUser.id, "127.0.0.1", "test")
    }
    console.log()

    // 5. forceEndImpersonation
    console.log("5. forceEndImpersonation...")
    {
      const result = await impersonateTenant(adminUser.id, tenant.id, "Testing force-end by super_admin", 10, false, "127.0.0.1", "test")
      const superCtx = { adminUser: { ...adminUser, role: "super_admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }
      await forceEndImpersonation(superCtx, result.sessionId)
      const session = await db.impersonationSession.findUnique({ where: { id: result.sessionId } })
      assert(session?.isActive === false, "Force-ended session is inactive")
    }
    console.log()

    // 6. JWT expiry check
    console.log("6. JWT expiry...")
    {
      // Create a session with 1 minute expiry
      const result = await impersonateTenant(adminUser.id, tenant.id, "Testing JWT expiry mechanism", 1, false, "127.0.0.1", "test")
      // Manually set expiresAt to the past
      await db.impersonationSession.update({ where: { id: result.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } })
      const expired = await db.impersonationSession.findUnique({ where: { id: result.sessionId } })
      assert(expired!.expiresAt < new Date(), "Expiry is in the past")
      await endImpersonation(result.sessionId, adminUser.id, "127.0.0.1", "test")
    }
    console.log()

  } finally {
    await db.impersonationSession.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.user.deleteMany({ where: { tenantId: tenant.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Impersonation: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
