import { db } from "../src/lib/db"
import { listScheduledReports, createScheduledReport, getScheduledReportDetail, updateScheduledReport, deleteScheduledReport, runScheduledReport, generateOnDemandReport, scheduleCron } from "../src/lib/admin/report-service"

let passed = 0, failed = 0
function assert(cond: boolean, label: string) { if (cond) { passed++; console.log(`  ✓ ${label}`) } else { failed++; console.error(`  ✗ ${label}`) } }

async function run() {
  console.log("=== Admin Report Tests ===\n")
  const adminUser = await db.adminUser.create({ data: { email: `test-rpt-${Date.now()}@mindstack.ai`, hashedPassword: "hash", name: "Test Report Admin", role: "admin" } })
  const ctx = { adminUser: { ...adminUser, role: "admin" }, adminUserId: adminUser.id, ip: "127.0.0.1", userAgent: "test" }

  try {
    console.log("1. createScheduledReport...")
    { const r = await createScheduledReport(ctx, { name: "Test Report", schedule: "0 9 * * 1", recipients: "test@test.com", format: "csv", reportType: "mrr" }); assert(!!r.id, "Report created"); assert(r.isActive === true, "Is active"); assert(!!r.nextRunAt, "Next run set"); var reportId = r.id }
    console.log("2. listScheduledReports...")
    { const r = await listScheduledReports({}, { limit: 10, offset: 0 }); assert(r.total >= 1, "Returns ≥1 report"); assert(r.rows.some((row: any) => row.id === reportId), "Includes test report") }
    console.log("3. getScheduledReportDetail...")
    { const r = await getScheduledReportDetail(reportId); assert(r?.name === "Test Report", "Name correct") }
    console.log("4. updateScheduledReport...")
    { await updateScheduledReport(ctx, reportId, { name: "Updated Report" }); const r = await getScheduledReportDetail(reportId); assert(r?.name === "Updated Report", "Name updated") }
    console.log("5. runScheduledReport...")
    { const r = await runScheduledReport(reportId); assert(r.fileUrl.startsWith("data:"), "File URL is data URL"); const updated = await getScheduledReportDetail(reportId); assert(!!updated?.lastRunAt, "Last run set") }
    console.log("6. generateOnDemandReport...")
    { const r = await generateOnDemandReport(ctx, { reportType: "churn", filters: {}, format: "csv" }); assert(r.downloadUrl.startsWith("data:"), "Download URL is data URL") }
    console.log("7. scheduleCron...")
    { await scheduleCron(); assert(true, "Schedule cron completed") }
    console.log("8. deleteScheduledReport...")
    { await deleteScheduledReport(ctx, reportId); const r = await listScheduledReports({}, { limit: 10, offset: 0 }); assert(!r.rows.some((row: any) => row.id === reportId), "Report deleted") }
    console.log()
  } finally {
    await db.scheduledReport.deleteMany({ where: { createdBy: adminUser.id } }).catch(() => {})
    await db.adminAuditLog.deleteMany({ where: { adminUserId: adminUser.id } })
    await db.adminUser.deleteMany({ where: { id: adminUser.id } })
  }
  console.log(`=== Admin Report: ${passed} passed, ${failed} failed ===`)
  process.exit(failed > 0 ? 1 : 0)
}
run().catch(e => { console.error(e); process.exit(1) })
