import { db } from "../src/lib/db"
import { listDsars, processExport, processDeletion, cancelDeletion, executeHardDelete, getGstReturns, getCertInIncidents, getRbiRefundTat, breachNotification } from "../src/lib/admin/compliance-service"
import { hashAdminPassword } from "../src/lib/admin/auth-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Compliance Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-comp-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Compliance", role: "compliance_officer" } })
  const tenant = await db.tenant.create({ data: { name: "Compliance Test Tenant", businessType: "coaching", planTier: "growth", status: "active", profileComplete: true, gstin: "27AAACR5055K1Z5" } })
  const adminCtx = { adminUser: { ...adminUser, role: "compliance_officer" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    // 1. listDsars
    console.log("1. listDsars...")
    {
      const result = await listDsars({}, { limit: 10, offset: 0 })
      assert(typeof result.total === "number", "Returns total count")
    }
    console.log()

    // 2. processExport
    console.log("2. processExport...")
    {
      const result = await processExport(adminCtx, tenant.id)
      assert(!!result.downloadUrl, "Download URL generated")
      assert(!!result.expiresAt, "Expiry set")
      assert(result.expiresAt > new Date(), "Expiry is in the future")
      const exportReq = await db.dataExportRequest.findFirst({ where: { tenantId: tenant.id, status: "ready" } })
      assert(!!exportReq, "DataExportRequest created with status ready")
    }
    console.log()

    // 3. processDeletion (requires prior export — done above)
    console.log("3. processDeletion...")
    {
      await processDeletion(adminCtx, tenant.id, "Testing deletion with prior export")
      const delReq = await db.dataDeletionRequest.findFirst({ where: { tenantId: tenant.id } })
      assert(!!delReq, "DataDeletionRequest created")
      assert(delReq?.status === "in_grace", "Status is in_grace")
      assert(!!delReq?.graceEndsAt, "Grace end date set")
      const tenantStatus = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(tenantStatus?.status === "pending_deletion", "Tenant status is pending_deletion")
    }
    console.log()

    // 4. cancelDeletion
    console.log("4. cancelDeletion...")
    {
      const delReq = await db.dataDeletionRequest.findFirst({ where: { tenantId: tenant.id } })
      await cancelDeletion(adminCtx, delReq!.id)
      const cancelled = await db.dataDeletionRequest.findUnique({ where: { id: delReq!.id } })
      assert(cancelled?.status === "cancelled", "Deletion cancelled")
      const tenantStatus = await db.tenant.findUnique({ where: { id: tenant.id } })
      assert(tenantStatus?.status === "active", "Tenant reactivated")
    }
    console.log()

    // 5. processDeletion without export → throws
    console.log("5. processDeletion without export...")
    {
      // Delete the export request first
      await db.dataExportRequest.deleteMany({ where: { tenantId: tenant.id } })
      try { await processDeletion(adminCtx, tenant.id, "No export"); assert(false, "Should throw without export") }
      catch (e: any) { assert(e.message.includes("Data export must be completed"), "Throws without prior export") }
    }
    console.log()

    // 6. getGstReturns
    console.log("6. getGstReturns...")
    {
      const result = await getGstReturns(adminCtx, "2026-10")
      assert(result.period === "2026-10", "Period correct")
      assert(!!result.gstr1, "GSTR-1 data present")
      assert(!!result.gstr3b, "GSTR-3B data present")
    }
    console.log()

    // 7. getCertInIncidents
    console.log("7. getCertInIncidents...")
    {
      const incident = await db.incident.create({ data: { title: "Test incident", severity: "sev2", status: "investigating" } })
      const result = await getCertInIncidents({}, { limit: 10, offset: 0 })
      assert(result.total >= 1, "Returns ≥1 incident")
      assert(!!result.rows[0].certInTimer, "CERT-In timer attached")
      assert(typeof result.rows[0].certInTimer.breached === "boolean", "Breached flag is boolean")
    }
    console.log()

    // 8. getRbiRefundTat
    console.log("8. getRbiRefundTat...")
    {
      const result = await getRbiRefundTat({})
      assert(typeof result.total === "number", "Returns total count")
    }
    console.log()

    // 9. breachNotification
    console.log("9. breachNotification...")
    {
      const incident = await breachNotification(adminCtx, { title: "Test breach", description: "Data breach test", affectedTenants: [tenant.id], severity: "sev1" })
      assert(!!incident.id, "Incident created")
      assert(incident.severity === "sev1", "Severity is sev1")
      assert(incident.status === "investigating", "Status is investigating")
      const report = await db.complianceReport.findFirst({ where: { type: "dpdp", createdBy: adminUser.id } })
      assert(!!report, "ComplianceReport created")
    }
    console.log()

  } finally {
    await db.incident.deleteMany({})
    await db.complianceReport.deleteMany({ where: { createdBy: adminUser.id } })
    await db.dataExportRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.dataDeletionRequest.deleteMany({ where: { tenantId: tenant.id } })
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.tenant.deleteMany({ where: { id: tenant.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }

  console.log(`\n=== Admin Compliance: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}

run().catch(e => { console.error(e); process.exit(1) })
