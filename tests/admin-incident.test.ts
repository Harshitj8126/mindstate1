import { db } from "../src/lib/db"
import { listIncidents, getIncidentDetail, createIncident, acknowledgeIncident, resolveIncident, generateCertInReport } from "../src/lib/admin/incident-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Incident Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-inc-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Incident Admin", role: "engineering" } })
  const ctx = { adminUser: { ...adminUser, role: "engineering" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    console.log("1. createIncident...")
    { const r = await createIncident(ctx, { title: "Test SEV1 incident", severity: "sev1" }); assert(!!r.id, "Incident created"); assert(r.status === "investigating", "Status is investigating"); assert(r.severity === "sev1", "Severity is sev1"); var incidentId = r.id }
    console.log("2. getIncidentDetail...")
    { const r = await getIncidentDetail(incidentId); assert(!!r, "Detail found"); assert(!!r.certInTimer, "CERT-In timer present"); assert(typeof r.certInTimer.breached === "boolean", "Breached is boolean") }
    console.log("3. listIncidents...")
    { const r = await listIncidents({ severity: "sev1" }, { limit: 10, offset: 0 }); assert(r.total >= 1, "Returns ≥1 incident") }
    console.log("4. acknowledgeIncident...")
    { await acknowledgeIncident(ctx, incidentId); const r = await getIncidentDetail(incidentId); assert(r.status === "identified", "Status is identified") }
    console.log("5. resolveIncident...")
    { await resolveIncident(ctx, incidentId, { postMortemUrl: "https://test.com/pm" }); const r = await getIncidentDetail(incidentId); assert(r.status === "resolved", "Status is resolved"); assert(!!r.resolvedAt, "ResolvedAt set") }
    console.log("6. generateCertInReport...")
    { const incident2 = await createIncident(ctx, { title: "CERT-In test", severity: "sev2" }); const r = await generateCertInReport(ctx, incident2.id); assert(r.fileUrl.startsWith("data:"), "Report URL is data URL"); const updated = await db.incident.findUnique({ where: { id: incident2.id } }); assert(updated?.certInReported === true, "certInReported set"); const report = await db.complianceReport.findFirst({ where: { type: "cert_in" } }); assert(!!report, "ComplianceReport created") }
    console.log()
  } finally {
    await db.complianceReport.deleteMany({ where: { createdBy: adminUser.id } })
    await db.incident.deleteMany({})
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`=== Admin Incident: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
