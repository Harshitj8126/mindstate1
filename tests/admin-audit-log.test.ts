import { db } from "../src/lib/db"
import { writeAdminAuditLog, queryAdminAuditLog, exportAuditLog, logPiiAccess, getPiiAccessLog, enforceRetentionPolicy } from "../src/lib/admin/audit-log-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Audit Log Tests ===\n")

  const adminUser = await db.adminUser.create({
    data: { email: `test-audit-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Auditor", role: "admin" },
  })
  const tenant = await db.tenant.create({
    data: { name: "Audit Test Tenant", businessType: "coaching", planTier: "growth" },
  })

  try {
    // 1. writeAdminAuditLog
    console.log("1. writeAdminAuditLog...")
    {
      const log = await writeAdminAuditLog({
        adminUserId: adminUser.id,
        actionType: "tenant_suspend",
        targetType: "tenant",
        targetId: tenant.id,
        reason: "Testing audit log",
        metadata: { test: true },
        ip: "192.168.1.1",
        userAgent: "test-agent",
      })
      assert(!!log.id, "Audit log created")
      assert(log.actionType === "tenant_suspend", "Action type correct")
      assert(log.targetId === tenant.id, "Target ID correct")
      assert(log.ip === "192.168.1.1", "IP correct")
    }
    console.log()

    // 2. queryAdminAuditLog
    console.log("2. queryAdminAuditLog...")
    {
      const result = await queryAdminAuditLog({ adminUserId: adminUser.id }, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 entry")
      assert(result.rows[0].adminUser?.name === "Test Auditor", "Includes admin user name")

      const filtered = await queryAdminAuditLog({ actionType: "nonexistent" }, { limit: 10, offset: 0 })
      assert(filtered.total === 0, "Filter by nonexistent actionType returns 0")
    }
    console.log()

    // 3. exportAuditLog
    console.log("3. exportAuditLog...")
    {
      const csv = await exportAuditLog({ adminUserId: adminUser.id })
      assert(csv.includes("id,adminUserId"), "CSV has headers")
      assert(csv.includes("tenant_suspend"), "CSV contains the action")
    }
    console.log()

    // 4. logPiiAccess
    console.log("4. logPiiAccess...")
    {
      await logPiiAccess({
        adminUserId: adminUser.id,
        tenantId: tenant.id,
        fields: ["phone", "email"],
        reason: "Testing PII access",
        ip: "10.0.0.1",
      })
      const piiLogs = await getPiiAccessLog({ tenantId: tenant.id }, { limit: 10, offset: 0 })
      assert(piiLogs.total >= 1, "PII access log entry created")
      assert(piiLogs.rows[0].actionType === "pii_access", "Action type is pii_access")
    }
    console.log()

    // 5. enforceRetentionPolicy
    console.log("5. enforceRetentionPolicy...")
    {
      // Create a very old audit log entry
      const oldDate = new Date(2000, 0, 1)
      await db.adminAuditLog.create({
        data: {
          adminUserId: adminUser.id,
          actionType: "tenant_suspend",
          targetType: "tenant",
          targetId: "old-tenant",
          reason: "Old entry",
          createdAt: oldDate,
        },
      })
      const before = await db.adminAuditLog.count({ where: { adminUserId: adminUser.id } })
      await enforceRetentionPolicy()
      const after = await db.adminAuditLog.count({ where: { adminUserId: adminUser.id } })
      assert(after < before, "Old entries deleted")
    }
    console.log()

  } finally {
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Audit Log: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
